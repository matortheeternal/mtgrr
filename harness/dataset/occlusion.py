"""Finds text that was painted and then covered on a dataset's images.

A render label lists every glyph Card Magician painted, including glyphs that
something painted later hides (a planeswalker's loyalty box over the end of a
long ability, a frame over misplaced flavor text). Such text is not on the
image, so its card cannot be answered and its lines must not be trained on.

A glyph is a candidate when an image painted after it covers at least 30% of
its ink box. Images often cover a glyph's box only with transparent pixels, so
the candidate is confirmed from the image itself: a visible glyph's ink box
holds both pixels of the text color and other pixels; a covered one holds
almost none of the text color, or nothing but it (dark text under a black box).

    .venv/bin/python harness/dataset/occlusion.py --dataset <dir> [--split val] [--run train-rare]

Writes <dataset>/occlusion/<split>.jsonl: one line per image with covered text.
With --run, checks only the index rows from those runs and adds what it finds
to the existing file.
"""
import argparse
import json
import os
import re
from multiprocessing import Pool

import numpy as np
from PIL import Image

CANDIDATE_OVERLAP = 0.3
COLOR_DISTANCE = 90
MIN_INK = 0.04
MAX_INK = 0.92
HEX = re.compile(r'^#([0-9a-f]{6})$', re.I)
RGB = re.compile(r'^rgba?\((\d+),\s*(\d+),\s*(\d+)')


def color(fill):
    if not isinstance(fill, str):
        return None
    match = HEX.match(fill)
    if match:
        value = match.group(1)
        return np.array([int(value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)
    match = RGB.match(fill)
    return np.array([float(match.group(i)) for i in (1, 2, 3)], dtype=np.float32) if match else None


def device_rect(matrix, x0, y0, x1, y1):
    a, b, c, d, e, f = matrix
    xs = [a * x + c * y + e for x, y in ((x0, y0), (x1, y1))]
    ys = [b * x + d * y + f for x, y in ((x0, y0), (x1, y1))]
    return min(xs), min(ys), max(xs), max(ys)


def overlap(r, s):
    return max(0.0, min(r[2], s[2]) - max(r[0], s[0])) * max(0.0, min(r[3], s[3]) - max(r[1], s[1]))


def covered_glyphs(label, pixels):
    later = []
    for image in label['images']:
        if len(image['args']) < 4:
            continue
        x, y, w, h = image['args'][-4:]
        later.append((image['paint'], device_rect(image['matrix'], x, y, x + w, y + h)))
    covered = []
    for glyph in label['glyphs']:
        source = label['sources'][glyph['source']] if glyph['source'] is not None else None
        if not source or not source.get('module') or not glyph['text'].strip():
            continue
        left, right, ascent, descent = glyph['ink']
        ink = device_rect(glyph['matrix'], glyph['x'] - left, glyph['y'] - ascent, glyph['x'] + right, glyph['y'] + descent)
        area = (ink[2] - ink[0]) * (ink[3] - ink[1])
        if area <= 0 or not any(paint > glyph['paint'] and overlap(ink, rect) > CANDIDATE_OVERLAP * area
                                for paint, rect in later):
            continue
        fill = color(glyph['fill'])
        x0, y0 = max(0, int(ink[0])), max(0, int(ink[1]))
        x1, y1 = min(pixels.shape[1], int(np.ceil(ink[2]))), min(pixels.shape[0], int(np.ceil(ink[3])))
        if fill is None or x1 <= x0 or y1 <= y0:
            continue
        box = pixels[y0:y1, x0:x1].reshape(-1, 3)
        share = float((np.linalg.norm(box - fill, axis=1) < COLOR_DISTANCE).mean())
        if share < MIN_INK or share > MAX_INK:
            covered.append({'text': glyph['text'], 'module': source['module'], 'subcard': source.get('subcard'),
                            'paint': glyph['paint'], 'ink': [round(v, 1) for v in ink], 'inkShare': round(share, 3)})
    return covered


def check(job):
    dataset, row = job
    with open(os.path.join(dataset, row['label'])) as file:
        label = json.load(file)
    with Image.open(os.path.join(dataset, row['image'])) as image:
        pixels = np.asarray(image.convert('RGB'), dtype=np.float32)
    covered = covered_glyphs(label, pixels)
    return {'image': row['image'], 'glyphs': covered} if covered else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', action='append')
    parser.add_argument('--processes', type=int, default=6)
    parser.add_argument('--run', action='append', help='check only rows of these runs, adding to existing results')
    args = parser.parse_args()
    os.makedirs(os.path.join(args.dataset, 'occlusion'), exist_ok=True)
    for split in args.split or ['train', 'val', 'test']:
        with open(os.path.join(args.dataset, 'index', f'{split}.jsonl')) as file:
            rows = [json.loads(line) for line in file if line.strip()]
        output = os.path.join(args.dataset, 'occlusion', f'{split}.jsonl')
        previous = []
        if args.run:
            rows = [row for row in rows if row.get('run') in args.run]
            if os.path.exists(output):
                with open(output) as file:
                    previous = [json.loads(line) for line in file if line.strip()]
        with Pool(args.processes) as pool:
            results = [result for result in pool.imap(check, [(args.dataset, row) for row in rows], chunksize=16) if result]
        checked = {row['image'] for row in rows}
        results = [result for result in previous if result['image'] not in checked] + results
        with open(output, 'w') as file:
            for result in results:
                file.write(json.dumps(result, ensure_ascii=False) + '\n')
        modules = {}
        for result in results:
            for module in {glyph['module'] for glyph in result['glyphs']}:
                modules[module] = modules.get(module, 0) + 1
        print(f'{split}: {len(results)} of {len(rows)} images with covered text {modules}', flush=True)


if __name__ == '__main__':
    main()
