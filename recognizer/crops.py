"""Cuts line crops for a dataset split.

Reads <dataset>/lines/<split>.jsonl (recognizer/extractLines.js) and writes
<out>/<split>/crops.u8 (every crop, HEIGHT x width x RGB, concatenated) and
<out>/<split>/lines.jsonl (each line with its crop's offset and width).

Each crop is the line's rectangle in canvas space, padded, mapped through the
paint transform, so rotated lines come out upright.

    .venv/bin/python recognizer/crops.py --dataset <dir> --out data/lines/cm-m15-v1 [--split val]
"""
import argparse
import json
import os
from collections import defaultdict
from multiprocessing import Pool

import numpy as np
from PIL import Image

HEIGHT = 48
MAX_WIDTH = HEIGHT * 40
# Horizontal padding, in font sizes (text lines) or symbol heights (symbol lines).
PAD_X = 0.25
PAD_SYMBOL = 0.15


def crop_rectangle(line):
    left, top, right, bottom = line['box']
    if line.get('fontSize'):
        pad = PAD_X * line['fontSize']
        return left - pad, top, right + pad, bottom
    pad = PAD_SYMBOL * (bottom - top)
    return left - pad, top - pad, right + pad, bottom + pad


def cut(image, line):
    left, top, right, bottom = crop_rectangle(line)
    width = max(1, min(MAX_WIDTH, round(HEIGHT * (right - left) / (bottom - top))))
    sx = (right - left) / width
    sy = (bottom - top) / HEIGHT
    a, b, c, d, e, f = line['matrix']
    # Output pixel (u, v) shows canvas point (left + u sx, top + v sy); the
    # paint matrix takes canvas points to image pixels.
    data = (a * sx, c * sy, a * left + c * top + e, b * sx, d * sy, b * left + d * top + f)
    crop = image.transform((width, HEIGHT), Image.Transform.AFFINE, data, resample=Image.Resampling.BICUBIC)
    return np.asarray(crop, dtype=np.uint8)


def work(job):
    dataset, image_path, lines = job
    with Image.open(os.path.join(dataset, image_path)) as image:
        image = image.convert('RGB')
        return [(line, cut(image, line)) for line in lines]


def build(dataset, out, split, processes):
    by_image = defaultdict(list)
    with open(os.path.join(dataset, 'lines', f'{split}.jsonl')) as source:
        for text in source:
            if text.strip():
                line = json.loads(text)
                by_image[line['image']].append(line)
    directory = os.path.join(out, split)
    os.makedirs(directory, exist_ok=True)
    offset = 0
    count = 0
    jobs = [(dataset, image, lines) for image, lines in by_image.items()]
    with open(os.path.join(directory, 'crops.u8'), 'wb') as crops, \
            open(os.path.join(directory, 'lines.jsonl'), 'w') as index, \
            Pool(processes) as pool:
        for results in pool.imap(work, jobs, chunksize=8):
            for line, crop in results:
                crops.write(crop.tobytes())
                line['offset'] = offset
                line['width'] = crop.shape[1]
                offset += crop.nbytes
                index.write(json.dumps(line, ensure_ascii=False) + '\n')
                count += 1
    meta = {'height': HEIGHT, 'channels': 3, 'lines': count, 'bytes': offset, 'dataset': dataset, 'split': split}
    with open(os.path.join(directory, 'meta.json'), 'w') as file:
        json.dump(meta, file, indent=2)
    print(f'{split}: {count} crops, {offset / 2**30:.2f} GiB')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--split', action='append')
    parser.add_argument('--processes', type=int, default=6)
    args = parser.parse_args()
    for split in args.split or ['val', 'test', 'train']:
        build(args.dataset, args.out, split, args.processes)


if __name__ == '__main__':
    main()
