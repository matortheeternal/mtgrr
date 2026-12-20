"""Finds images whose text lines overlap.

A generator can draw two pieces of text over each other: a long name run
into the mana cost, a credit run into the P/T, a footnote over the collector
number. Neither line's label then matches what its pixels show, so such
images are left out of datasets (mixed.py) instead of being trained or
scored on.

Two lines overlap when their letter bodies intersect in the image. A text
line's body runs from its baseline up to about its x-height, inset a little
at the ends; a symbol line's is its middle half. Both must overlap by more
than OVERLAP_EM of the smaller line's size in each direction, so lines that
only touch, such as tightly set rules text, don't count.

    .venv/bin/python harness/dataset/overlaps.py data/datasets/mixed-v2 [split...]
"""
import json
import os
import sys
from collections import Counter, defaultdict

# Lines' boxes, as harness/dataset/extractLines.js (lib/lines.js) writes them:
# from 1 em above the baseline to 0.35 em below it.
LINE_BOTTOM = 0.35
BODY_TOP, BODY_BOTTOM = 0.55, 0.05
OVERLAP_EM = 0.05


def size_of(line):
    left, top, right, bottom = line['box']
    return line.get('fontSize') or (bottom - top)


def body(line):
    """The line's letter body in image pixels: (x0, y0, x1, y1)."""
    left, top, right, bottom = line['box']
    size = line.get('fontSize')
    if size:
        baseline = bottom - LINE_BOTTOM * size
        y0, y1 = baseline - BODY_TOP * size, baseline - BODY_BOTTOM * size
        inset = 0.05 * size
    else:
        height = bottom - top
        y0, y1 = top + 0.25 * height, bottom - 0.25 * height
        inset = 0.1 * height
    x0, x1 = left + inset, right - inset
    a, b, c, d, e, f = line['matrix']
    xs = [a * x + c * y + e for x in (x0, x1) for y in (y0, y1)]
    ys = [b * x + d * y + f for x in (x0, x1) for y in (y0, y1)]
    return min(xs), min(ys), max(xs), max(ys)


def overlapping(lines):
    """Pairs of one image's lines whose letter bodies overlap."""
    bodies = [body(line) for line in lines]
    sizes = [size_of(line) for line in lines]
    pairs = []
    for i in range(len(lines)):
        for j in range(i + 1, len(lines)):
            a, b = bodies[i], bodies[j]
            least = OVERLAP_EM * min(sizes[i], sizes[j])
            if min(a[2], b[2]) - max(a[0], b[0]) > least and min(a[3], b[3]) - max(a[1], b[1]) > least:
                pairs.append((lines[i], lines[j]))
    return pairs


def flagged_images(lines):
    """{image: overlapping pairs} for a split's lines."""
    by_image = defaultdict(list)
    for line in lines:
        by_image[line['image']].append(line)
    found = {}
    for image, image_lines in by_image.items():
        pairs = overlapping(image_lines)
        if pairs:
            found[image] = pairs
    return found


def describe(pairs):
    return [{'regions': [a['region'], b['region']], 'texts': [a['text'], b['text']]} for a, b in pairs]


def main():
    dataset, splits = sys.argv[1], sys.argv[2:] or ['train', 'val', 'test']
    for split in splits:
        path = os.path.join(dataset, 'lines', f'{split}.jsonl')
        if not os.path.exists(path):
            continue
        with open(path) as file:
            lines = [json.loads(text) for text in file if text.strip()]
        found = flagged_images(lines)
        images = {line['image'] for line in lines}
        print(f'{split}: {len(found)} of {len(images)} images with overlapping text')
        pairs = Counter(tuple(sorted(region.split('.')[-1] for region in (a['region'], b['region'])))
                        for image_pairs in found.values() for a, b in image_pairs)
        for (first, second), count in pairs.most_common(12):
            print(f'  {count:5d}  {first} / {second}')


if __name__ == '__main__':
    main()
