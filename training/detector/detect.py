"""Turns the detector's maps into lines, and lines into recognizer crops."""
import numpy as np
import torch

from training.detector.data import LINE_BOTTOM, LINE_TOP, STRIDE
from training.detector.model import split_outputs

THRESHOLD = 0.5
MIN_PIXELS = 6


def runs(row):
    """Starts and ends (exclusive) of the True runs in a boolean row."""
    edges = np.flatnonzero(np.diff(np.concatenate([[False], row, [False]]).astype(np.int8)))
    return edges[0::2], edges[1::2]


def components(mask):
    """Connected blobs of a boolean mask, each a list of (row, start, end) runs.
    Runs join when they overlap a run in the row above."""
    parent = []
    all_runs = []
    previous = []

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for row in range(mask.shape[0]):
        current = []
        for start, end in zip(*runs(mask[row])):
            index = len(all_runs)
            all_runs.append((row, int(start), int(end)))
            parent.append(index)
            for other in previous:
                _, other_start, other_end = all_runs[other]
                if start < other_end and other_start < end:
                    a, b = find(index), find(other)
                    if a != b:
                        parent[b] = a
            current.append(index)
        previous = current
    blobs = {}
    for index, run in enumerate(all_runs):
        blobs.setdefault(find(index), []).append(run)
    return list(blobs.values())


def lines_from_maps(core, offset, size, region, names):
    """core, offset, size: H x W arrays; region: R x H x W probabilities of
    the regions `names`."""
    lines = []
    for blob in components(core > THRESHOLD):
        rows = np.concatenate([np.full(end - start, row) for row, start, end in blob])
        cols = np.concatenate([np.arange(start, end) for _, start, end in blob])
        if len(rows) < MIN_PIXELS:
            continue
        em = float(np.exp(np.median(size[rows, cols])))
        baseline = float(np.median((rows + 0.5) * STRIDE + offset[rows, cols] * em))
        votes = region[:, rows, cols].sum(axis=1)
        name = names[int(votes.argmax())]
        lines.append({
            'baseline': baseline, 'left': float(cols.min() * STRIDE), 'right': float((cols.max() + 1) * STRIDE),
            'em': em, 'region': name, 'symbols': name in ('cost', 'chapter'), 'pixels': int(len(rows)),
        })
    lines.sort(key=lambda line: (line['baseline'], line['left']))
    return lines


@torch.no_grad()
def detect(model, images, sizes):
    """Lines for a batch of padded images; sizes are the unpadded (height, width)."""
    with torch.autocast('cuda', dtype=torch.bfloat16):
        outputs = model(images).float()
    core, offset, size, region = split_outputs(outputs)
    core = torch.sigmoid(core).cpu().numpy()
    offset, size = offset.cpu().numpy(), size.cpu().numpy()
    region = torch.softmax(region, 1).cpu().numpy()
    result = []
    for i, (height, width) in enumerate(sizes):
        h, w = height // STRIDE, width // STRIDE
        result.append(lines_from_maps(core[i, :h, :w], offset[i, :h, :w], size[i, :h, :w], region[i, :, :h, :w],
                                      model.regions))
    return result


def crop_line(line):
    """The line in the form recognizer/crops.py cuts: image pixels, identity transform."""
    if line['symbols']:
        box = [line['left'], line['baseline'] - line['em'], line['right'], line['baseline']]
        return {'box': box, 'matrix': [1, 0, 0, 1, 0, 0], 'fontSize': None}
    box = [line['left'], line['baseline'] - LINE_TOP * line['em'], line['right'], line['baseline'] + LINE_BOTTOM * line['em']]
    return {'box': box, 'matrix': [1, 0, 0, 1, 0, 0], 'fontSize': line['em']}
