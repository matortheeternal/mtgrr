"""Cuts line crops for a dataset split.

Reads <dataset>/lines/<split>.jsonl (recognizer/extractLines.js) and writes
<out>/<split>/crops.u8 (every crop, HEIGHT x width x RGB, concatenated) and
<out>/<split>/lines.jsonl (each line with its crop's offset and width).

Each crop is the line's rectangle in canvas space, padded, mapped through the
paint transform, so rotated lines come out upright.

With --framed, each crop is instead the image's own pixels around the line,
with a margin, turned upright, and the line records the matrix taking canvas
points to them (toCrop). Training cuts these with a jittered frame
(data.py), as a detector's lines would be cut from the image.

With --png, each crop is stored PNG-compressed (crops.png.bin, the crop's
`offset` and `bytes`): about 43% of the raw size, 0.7 ms to decode.

    .venv/bin/python -m training.recognizer.crops --dataset <dir> --out data/lines/cm-m15-v1 [--split val] [--framed] [--png]
"""
import argparse
import io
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
# A text line's box, in font sizes from its baseline (labels/lines.js).
LINE_TOP, LINE_BOTTOM = 1.0, 0.35
# Margin of a framed crop beyond the line's box: left, top, right, bottom, in
# font sizes or symbol heights. Enough for any frame data.py's jitter cuts.
MARGIN_TEXT = (0.75, 0.25, 0.85, 0.2)
MARGIN_SYMBOL = (0.65, 0.4, 0.65, 0.4)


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


def output_width(line):
    left, top, right, bottom = crop_rectangle(line)
    return max(1, min(MAX_WIDTH, round(HEIGHT * (right - left) / (bottom - top))))


def upright(k, width, height):
    """Takes points of a width x height region to the region turned by
    numpy.rot90(region, k)."""
    return [np.eye(3),
            np.array([[0, 1, 0], [-1, 0, width], [0, 0, 1]]),
            np.array([[-1, 0, width], [0, -1, height], [0, 0, 1]]),
            np.array([[0, -1, height], [1, 0, 0], [0, 0, 1]])][k]


def frame(image, line):
    """The image's pixels around the line, upright, and the matrix (in the
    label's [a, b, c, d, e, f] form) taking canvas points to them."""
    left, top, right, bottom = line['box']
    unit = line['fontSize'] or (bottom - top)
    m_left, m_top, m_right, m_bottom = MARGIN_TEXT if line['fontSize'] else MARGIN_SYMBOL
    a, b, c, d, e, f = line['matrix']
    paint = np.array([[a, c, e], [b, d, f], [0, 0, 1]])
    xs, ys = [left - m_left * unit, right + m_right * unit], [top - m_top * unit, bottom + m_bottom * unit]
    corners = paint @ np.array([[x, y, 1] for x in xs for y in ys]).T
    x0, y0 = max(int(np.floor(corners[0].min())), 0), max(int(np.floor(corners[1].min())), 0)
    x1, y1 = min(int(np.ceil(corners[0].max())), image.width), min(int(np.ceil(corners[1].max())), image.height)
    region = np.asarray(image)[y0:y1, x0:x1]
    # Turn the region so the canvas x axis runs to the right.
    k = 0 if a > abs(b) else 1 if b > abs(a) else 2 if -a > abs(b) else 3
    to_crop = upright(k, x1 - x0, y1 - y0) @ np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]]) @ paint
    crop = np.ascontiguousarray(np.rot90(region, k))
    matrix = [to_crop[0, 0], to_crop[1, 0], to_crop[0, 1], to_crop[1, 1], to_crop[0, 2], to_crop[1, 2]]
    return crop, [round(float(value), 6) for value in matrix]


def room(line, lines):
    """Free space, in the line's font sizes (or symbol heights), between the
    line and the nearest line beside it on the left and on the right: a
    jittered frame must not take in a neighbour's text that its label lacks,
    such as the ability beside a planeswalker's loyalty cost."""
    left, top, right, bottom = line['box']
    unit = line['fontSize'] or (bottom - top)
    free_left = free_right = 10.0
    for other in lines:
        o_left, o_top, o_right, o_bottom = other['box']
        if other is line or other['matrix'] != line['matrix']:
            continue
        if min(bottom, o_bottom) - max(top, o_top) < 0.3 * min(bottom - top, o_bottom - o_top):
            continue
        if o_left >= right:
            free_right = min(free_right, (o_left - right) / unit)
        elif o_right <= left:
            free_left = min(free_left, (left - o_right) / unit)
    return round(free_left, 3), round(free_right, 3)


def png(crop):
    buffer = io.BytesIO()
    Image.fromarray(crop).save(buffer, format='PNG', compress_level=6)
    return buffer.getvalue()


def work(job):
    dataset, image_path, lines, framed, compress = job
    with Image.open(os.path.join(dataset, image_path)) as image:
        image = image.convert('RGB')
        if not framed:
            results = [({**line, 'width': crop.shape[1]}, crop) for line in lines for crop in [cut(image, line)]]
        else:
            results = []
            for line in lines:
                crop, to_crop = frame(image, line)
                results.append(({**line, 'toCrop': to_crop, 'cropHeight': crop.shape[0], 'cropWidth': crop.shape[1],
                                 'width': output_width(line), 'room': room(line, lines)}, crop))
        return [(line, png(crop) if compress else crop.tobytes()) for line, crop in results]


def build(dataset, out, split, processes, framed=False, compress=False):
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
    jobs = [(dataset, image, lines, framed, compress) for image, lines in by_image.items()]
    with open(os.path.join(directory, 'crops.png.bin' if compress else 'crops.u8'), 'wb') as crops, \
            open(os.path.join(directory, 'lines.jsonl'), 'w') as index, \
            Pool(processes) as pool:
        for results in pool.imap(work, jobs, chunksize=8):
            for line, data in results:
                crops.write(data)
                line['offset'] = offset
                if compress:
                    line['bytes'] = len(data)
                offset += len(data)
                index.write(json.dumps(line, ensure_ascii=False) + '\n')
                count += 1
    meta = {'height': HEIGHT, 'channels': 3, 'lines': count, 'bytes': offset, 'dataset': dataset, 'split': split,
            'framed': framed, 'png': compress}
    with open(os.path.join(directory, 'meta.json'), 'w') as file:
        json.dump(meta, file, indent=2)
    print(f'{split}: {count} crops, {offset / 2**30:.2f} GiB')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--split', action='append')
    parser.add_argument('--processes', type=int, default=6)
    parser.add_argument('--framed', action='store_true', help='keep a margin around each line, for jittered training')
    parser.add_argument('--png', action='store_true', help='store crops PNG-compressed')
    args = parser.parse_args()
    for split in args.split or ['val', 'test', 'train']:
        build(args.dataset, args.out, split, args.processes, args.framed, args.png)


if __name__ == '__main__':
    main()
