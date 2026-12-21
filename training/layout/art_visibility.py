"""Where art shows through each Card Magician template (art_visibility.npz
for layout/art.py): renders of the same
cards with all-white and all-black art (harness --art pools), compared.

Visibility of a pixel = (white - black) / 255, the least over RGB: 1 where
the art shows fully, 0 where something covers it, between under see-through
parts. Cards are grouped by template and art boxes; a group's map is the
value that 95% of its cards reach at each pixel (so one card's text over the
art does not mark it covered for all). Double-faced cards are left out of a
group that has other cards: the face symbol's shadow reaches into the art,
and over half of the measured M15 cards had one.

    node harness/card-magician/cli.js --count 1200 --balance-layouts --seed artmask --image-type png \
        --art <folder with one all-white image> --out data/art-masks --name white
    (the same with an all-black image, --name black)
    .venv/bin/python -m training.layout.art_visibility data/art-masks --out data/layout/art-visibility.npz
"""
import collections
import json
import os
import sys

import numpy as np
from PIL import Image

root = sys.argv[1]
out = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else os.path.join(root, 'visibility.npz')
groups = collections.defaultdict(list)
white_root = os.path.join(root, 'white')
for dirpath, _, files in os.walk(white_root):
    for name in files:
        if not name.endswith('.json') or name in ('run.json', 'batch.json', 'exports.json'):
            continue
        label = json.load(open(os.path.join(dirpath, name)))
        if 'modules' not in label:
            continue
        image = os.path.join(dirpath, label['image']['file'])
        other = image.replace(white_root, os.path.join(root, 'black'), 1)
        if not os.path.exists(other):
            continue
        arts = tuple(tuple(round(v) for v in m['box']) for m in label['modules'] if m['module'] == 'Art' and m['visible'])
        if arts:
            face = any(m['module'] == 'FaceSymbol' and m['visible'] for m in label['modules'])
            groups[label['card']['template'], arts].append((image, other, face))

maps, summary = {}, {}
for (template, arts), cards in sorted(groups.items()):
    pairs = [(white, black) for white, black, face in cards if not face] or [card[:2] for card in cards]
    stack = []
    for white, black in pairs:
        w = np.asarray(Image.open(white).convert('RGB'), dtype=np.int16)
        b = np.asarray(Image.open(black).convert('RGB'), dtype=np.int16)
        stack.append(((w - b).min(axis=2).clip(0, 255)).astype(np.uint8))
    full = np.percentile(np.stack(stack), 5, axis=0).astype(np.uint8)
    for index, (left, top, width, height) in enumerate(arts):
        key = f'{template}|{index}|{left},{top},{width},{height}'
        crop = full[top:top + height, left:left + width]
        maps[key] = crop
        shown = crop >= 250
        partial = (crop > 5) & (crop < 250)
        summary[key] = {'cards': len(pairs), 'shown': round(float(shown.mean()), 4),
                        'partial': round(float(partial.mean()), 4), 'covered': round(float((crop <= 5).mean()), 4)}
        print(f'{key:52} {len(pairs):4} cards: shown {shown.mean():6.1%}, see-through {partial.mean():6.1%}, '
              f'covered {(crop <= 5).mean():6.1%}')
np.savez_compressed(out, **maps)
json.dump(summary, open(os.path.splitext(out)[0] + '.json', 'w'), indent=2)
