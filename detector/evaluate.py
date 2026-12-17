"""Measures the line detector on a split, alone and in front of the recognizer.

Detection: each labelled line is matched to the detected line on the same
baseline (within 0.35 em) whose horizontal extent overlaps it most (IoU over
0.5). Unmatched labelled lines are missed; unmatched detections are extra.

Reading: every detected line is cut and read as recognizer/crops.py cuts
lines. An image has an end-to-end primary error when a labelled primary line
(not flavor or Card Magician's own reminder text) is missed, read wrong, or
given the wrong region, or when an extra detection reads as text. The oracle
reads the labelled lines' own crops, for comparison.

    .venv/bin/python detector/evaluate.py --dataset <dir> --detector data/detector/det-1/best.pt \
        --recognizer data/recognizer/crnn-2/best.pt --out data/detector/det-1/val.json

With --masks, lines outside where the card's template puts text are dropped
(masks.py); the template is the labelled one until a template stage exists.
"""
import argparse
import importlib.util
import json
import os
import sys
import time

import numpy as np
import torch
from PIL import Image

from data import REGIONS, SECONDARY, load_image, read_split, rescale
from detect import crop_line, detect
import masks as text_masks
from model import load

RECOGNIZER = os.path.join(os.path.dirname(__file__), '../recognizer')


def load_module(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(RECOGNIZER, file))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


recognizer_model = load_module('recognizer_model', 'model.py')
recognizer_crops = load_module('recognizer_crops', 'crops.py')


def overlap(a, b):
    inner = min(a['right'], b['right']) - max(a['left'], b['left'])
    outer = max(a['right'], b['right']) - min(a['left'], b['left'])
    return max(inner, 0) / outer if outer > 0 else 0


def match(truth, found):
    """Pairs (truth index, found index), best horizontal overlap first."""
    candidates = []
    for i, t in enumerate(truth):
        for j, f in enumerate(found):
            if abs(f['baseline'] - t['baseline']) < 0.35 * t['em']:
                iou = overlap(t, f)
                if iou > 0.5:
                    candidates.append((iou, i, j))
    pairs, used_t, used_f = [], set(), set()
    for _, i, j in sorted(candidates, reverse=True):
        if i not in used_t and j not in used_f:
            pairs.append((i, j))
            used_t.add(i)
            used_f.add(j)
    return pairs


class Reader:
    def __init__(self, checkpoint, device):
        checkpoint = torch.load(checkpoint, map_location='cpu', weights_only=False)
        config = checkpoint['config']
        self.tokens = config['tokens']
        self.model = recognizer_model.CRNN(len(self.tokens), height=config['height'], stride=config['stride'])
        self.model.load_state_dict(checkpoint['model'])
        self.model.to(device).eval()
        self.device = device

    @torch.no_grad()
    def read(self, crops):
        order = sorted(range(len(crops)), key=lambda i: crops[i].shape[1])
        texts = [None] * len(crops)
        for start in range(0, len(order), 256):
            batch = order[start:start + 256]
            width = max(crops[i].shape[1] for i in batch)
            images = torch.zeros(len(batch), 3, crops[0].shape[0], width)
            for position, i in enumerate(batch):
                images[position, :, :, :crops[i].shape[1]] = torch.from_numpy(np.array(crops[i])).permute(2, 0, 1).float() / 255 - 0.5
            widths = torch.tensor([crops[i].shape[1] for i in batch])
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = self.model(images.to(self.device)).float()
            for i, ids in zip(batch, recognizer_model.greedy_decode(logits, self.model.frames(widths))):
                # Lines never start or end with a space.
                texts[i] = ''.join(self.tokens[t] for t in ids).strip(' ')
        return texts


def percentiles(values):
    if not values:
        return {}
    values = np.abs(np.array(values))
    return {p: round(float(np.percentile(values, p)), 4) for p in (50, 90, 99)} | {'max': round(float(values.max()), 4)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', default='val')
    parser.add_argument('--detector', required=True)
    parser.add_argument('--recognizer', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--limit', type=int)
    parser.add_argument('--masks', help='text masks (masks.py) to drop lines outside')
    parser.add_argument('--lines-out', help="write each image's found lines and their text (JSON lines), for assembly")
    args = parser.parse_args()
    device = torch.device('cuda')

    detector = load(args.detector, device)
    reader = Reader(args.recognizer, device)
    masks = text_masks.load(args.masks) if args.masks else None
    templates = text_masks.templates(args.dataset, args.split)

    items = sorted(read_split(args.dataset, args.split).items())[:args.limit]
    counts = {'images': len(items), 'truthLines': 0, 'missed': 0, 'extra': 0, 'regionWrong': 0}
    geometry = {'baseline': [], 'em': [], 'left': [], 'right': []}
    oracle_errors, e2e_errors, detection_errors = set(), set(), set()
    failures = []
    detect_seconds = 0.0
    lines_out = open(args.lines_out, 'w') if args.lines_out else None
    for start in range(0, len(items), 8):
        batch = items[start:start + 8]
        loaded = [load_image(os.path.join(args.dataset, path)) for path, _ in batch]
        images = torch.stack([image for image, _, _ in loaded]).to(device).contiguous(memory_format=torch.channels_last)
        torch.cuda.synchronize()
        began = time.time()
        found_all = detect(detector, images, [size for _, size, _ in loaded])
        torch.cuda.synchronize()
        detect_seconds += time.time() - began
        for (path, truth), found, (_, _, scale) in zip(batch, found_all, loaded):
            if masks is not None:
                found = text_masks.keep(found, masks.get(templates[path]))
            found = [rescale(f, 1 / scale) for f in found]  # back to the file's pixels
            with Image.open(os.path.join(args.dataset, path)) as image:
                image = image.convert('RGB')
                found_crops = [recognizer_crops.cut(image, crop_line(f)) for f in found]
                truth_crops = [recognizer_crops.cut(image, t['label']) for t in truth]
            texts = reader.read(found_crops + truth_crops)
            found_texts, oracle_texts = texts[:len(found)], texts[len(found):]
            if lines_out:
                kept = [{key: f[key] for key in ('baseline', 'left', 'right', 'em', 'region')} | {'text': text}
                        for f, text in zip(found, found_texts)]
                lines_out.write(json.dumps({'image': path, 'lines': kept}, ensure_ascii=False) + '\n')
            pairs = dict(match(truth, found))
            matched_found = set(pairs.values())
            counts['truthLines'] += len(truth)
            problems = []
            for i, t in enumerate(truth):
                primary = REGIONS[t['region']] not in SECONDARY
                if primary and oracle_texts[i] != t['text']:
                    oracle_errors.add(path)
                if i not in pairs:
                    counts['missed'] += 1
                    detection_errors.add(path)
                    problems.append({'kind': 'missed', 'expected': t['text'], 'region': REGIONS[t['region']]})
                    continue
                f = found[pairs[i]]
                geometry['baseline'].append((f['baseline'] - t['baseline']) / t['em'])
                geometry['em'].append(f['em'] / t['em'] - 1)
                geometry['left'].append((f['left'] - t['left']) / t['em'])
                geometry['right'].append((f['right'] - t['right']) / t['em'])
                if f['region'] != REGIONS[t['region']]:
                    counts['regionWrong'] += 1
                    detection_errors.add(path)
                    problems.append({'kind': 'region', 'expected': t['text'], 'region': REGIONS[t['region']],
                                     'found': f['region']})
                if primary and (found_texts[pairs[i]] != t['text'] or f['region'] != REGIONS[t['region']]):
                    e2e_errors.add(path)
                    if found_texts[pairs[i]] != t['text']:
                        problems.append({'kind': 'read', 'expected': t['text'], 'read': found_texts[pairs[i]],
                                         'oracle': oracle_texts[i], 'region': REGIONS[t['region']]})
            for i, t in enumerate(truth):
                if i not in pairs and REGIONS[t['region']] not in SECONDARY:
                    e2e_errors.add(path)
            for j, f in enumerate(found):
                if j not in matched_found:
                    counts['extra'] += 1
                    detection_errors.add(path)
                    problems.append({'kind': 'extra', 'read': found_texts[j], 'region': f['region'],
                                     'box': [round(f['left']), round(f['baseline']), round(f['right']), round(f['em'], 1)]})
                    if found_texts[j]:
                        e2e_errors.add(path)
            if problems:
                failures.append({'image': path, 'problems': problems})
        if (start // 8) % 50 == 0:
            print(f'{start + len(batch)}/{len(items)} images', flush=True)

    if lines_out:
        lines_out.close()
    images = counts['images']
    report = {
        'detector': args.detector, 'recognizer': args.recognizer, 'masks': args.masks, 'split': args.split, **counts,
        'imagesWithDetectionErrors': len(detection_errors),
        'oracle': {'imagesWithPrimaryErrors': len(oracle_errors), 'per100': round(100 * len(oracle_errors) / images, 2)},
        'endToEnd': {'imagesWithPrimaryErrors': len(e2e_errors), 'per100': round(100 * len(e2e_errors) / images, 2)},
        'geometryEm': {key: percentiles(values) for key, values in geometry.items()},
        'detectMsPerImage': round(1000 * detect_seconds / images, 1),
    }
    # A mixed dataset's images sit under runs/<source>/: the same counts by source.
    sources = {}
    for path, _ in items:
        source = path.split('/')[1] if path.startswith('runs/') else None
        sources.setdefault(source, []).append(path)
    if len(sources) > 1:
        report['bySource'] = {source: {
            'images': len(paths),
            'imagesWithDetectionErrors': sum(path in detection_errors for path in paths),
            'oraclePer100': round(100 * sum(path in oracle_errors for path in paths) / len(paths), 2),
            'endToEndPer100': round(100 * sum(path in e2e_errors for path in paths) / len(paths), 2),
        } for source, paths in sorted(sources.items())}
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w') as file:
        json.dump(report, file, indent=2)
    with open(os.path.splitext(args.out)[0] + '-failures.jsonl', 'w') as file:
        for failure in failures:
            file.write(json.dumps(failure, ensure_ascii=False) + '\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
