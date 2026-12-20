"""Where each template puts text, learned from a dataset's training labels.

A card's art can hold text of its own: a map's place names, or a scan of
another card. No label ever covers it, so a line the detector finds where no
training line of the same template ever was is dropped. A mask marks the
cells of an 8 px grid that some training line's core touched, grown by two
cells. The grid is square, 1046 px each way, so a landscape export (MSE's
battles and split cards, 1046 px wide at the detector's scale) fits as well
as a portrait one.

    .venv/bin/python -m training.detector.masks --dataset <dir> --out data/detector/det-1/masks.npz
"""
import argparse
import json
import os

import numpy as np

from training.detector.data import core_rows, image_line, image_scale, is_rotated, rescale

CELL = 8
GROW = 2
# A line stays when at least this share of its core's cells is in the mask.
INSIDE = 0.5


def core_cells(line):
    top, bottom = core_rows(line)
    return (max(int(top // CELL), 0), int(bottom // CELL) + 1,
            max(int(line['left'] // CELL), 0), int(line['right'] // CELL) + 1)


def templates(dataset, split):
    """Image path -> its template, from the split's line labels."""
    result = {}
    with open(os.path.join(dataset, 'lines', f'{split}.jsonl')) as file:
        for text in file:
            if text.strip():
                line = json.loads(text)
                result[line['image']] = line['template']
    return result


def build(dataset, height=1046, width=1046):
    rows, cols = -(-height // CELL), -(-width // CELL)
    masks = {}
    with open(os.path.join(dataset, 'lines', 'train.jsonl')) as file:
        for text in file:
            if not text.strip():
                continue
            label = json.loads(text)
            if is_rotated(label):
                continue
            mask = masks.setdefault(label['template'], np.zeros((rows, cols), bool))
            y0, y1, x0, x1 = core_cells(rescale(image_line(label), image_scale(os.path.join(dataset, label['image']))))
            mask[y0:y1, x0:x1] = True
    for template, mask in masks.items():
        grown = np.zeros((rows + 2 * GROW, cols + 2 * GROW), bool)
        for dy in range(2 * GROW + 1):
            for dx in range(2 * GROW + 1):
                grown[dy:dy + rows, dx:dx + cols] |= mask
        masks[template] = grown[GROW:GROW + rows, GROW:GROW + cols]
    return masks


def save(masks, path):
    np.savez_compressed(path, **{template.replace('/', '|'): mask for template, mask in masks.items()})


def load(path):
    with np.load(path) as file:
        return {name.replace('|', '/'): file[name] for name in file.files}


def keep(lines, mask):
    """The lines whose cores lie mostly where the template puts text. A
    template with no mask keeps everything."""
    if mask is None:
        return lines
    kept = []
    for line in lines:
        y0, y1, x0, x1 = core_cells(line)
        cells = mask[y0:y1, x0:x1]
        if cells.size and cells.mean() >= INSIDE:
            kept.append(line)
    return kept


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    masks = build(args.dataset)
    save(masks, args.out)
    for template, mask in sorted(masks.items()):
        print(f'{template}: {mask.mean():.0%} of the card')


if __name__ == '__main__':
    main()
