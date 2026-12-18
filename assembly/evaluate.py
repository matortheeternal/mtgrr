"""Scores assembly on a dataset split.

With labelled lines standing in for the detector and recognizer (the oracle
test), every error is assembly's own:

    .venv/bin/python assembly/evaluate.py --dataset data/datasets/cm-m15-v2 --split val \
        --out data/assembly/oracle-val

End to end, from the lines that detector/evaluate.py --lines-out found and read:

    .venv/bin/python assembly/evaluate.py --lines data/detector/det-2/val-crnn-3-lines.jsonl \
        --out data/assembly/det-2-crnn-3-val

With nothing from the answer keys, taking layout, template, rarity and color
indicator from the visual model and layout rules (visual/predict.py); a
rarity letter read in the footer wins over the set symbol's rarity:

    .venv/bin/python assembly/evaluate.py --lines data/detector/det-3/val-cm-v3-crnn-4-lines.jsonl \
        --facts data/visual/vis-1/facts-mixed-v1-val.jsonl --out data/assembly/det-3-crnn-4-vis-1

Without --facts, those fields (and the watermark) are copied from the answer
keys. On a mixed dataset only the cards with answer keys are scored. Images with
rotated text (split and room halves) are left out, as the detector leaves
them to the template stage. Predictions are scored by eval/cli.js.
"""
import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '../detector'))
from data import REGIONS, read_split  # noqa: E402

sys.path.insert(0, HERE)
from assemble import assemble, rarity  # noqa: E402

COPIED = ['rarity', 'colorIndicator']


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', default='data/datasets/cm-m15-v3')
    parser.add_argument('--split', default='val')
    parser.add_argument('--lines', help='found and read lines (detector/evaluate.py --lines-out); default: the labels')
    parser.add_argument('--out', required=True)
    parser.add_argument('--facts', help='card facts (visual/predict.py); default: copied from the answer keys')
    parser.add_argument('--failures', default='20')
    args = parser.parse_args()

    keys = {}
    with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
        for line in file:
            row = json.loads(line)
            if row.get('key'):  # a mixed dataset's MSE and Card Conjurer cards have none
                keys[row['image']] = row['key']

    facts = {}
    if args.facts:
        with open(args.facts) as file:
            for row in map(json.loads, file):
                # The facts may come from a mixed dataset with this one's images under runs/cm/.
                facts[row['image']] = facts.setdefault(row['image'].removeprefix('runs/cm/'), row)

    os.makedirs(args.out, exist_ok=True)
    if args.lines:
        with open(args.lines) as file:
            images = {row['image']: row['lines'] for row in map(json.loads, file)}
    else:
        images = {image: [{**line, 'region': REGIONS[line['region']]} for line in lines]
                  for image, lines in read_split(args.dataset, args.split).items()}
    predictions = os.path.join(args.out, 'predictions.jsonl')
    with open(predictions, 'w') as file:
        for image, lines in sorted(images.items()):
            if image not in keys:
                continue
            key = keys[image]
            card = facts[image] if args.facts else {'layout': key['layout'], 'template': key['template'],
                                                     **{field: key['fields'][field] for field in COPIED}}
            result = assemble(lines, card['template'])
            for field in COPIED:
                result['fields'][field] = card[field]
            if args.facts:  # the footer's letter, or else the set symbol
                result['fields']['rarity'] = rarity(lines, card['rarity'], card.get('rarityConfidence'),
                                                   card['layout'], result['fields'].get('typeLine'))['rarity']
                result['fields']['watermark'] = card.get('watermark')
            else:
                result['fields']['watermark'] = key['fields'].get('watermark')
            file.write(json.dumps({'image': image, 'layout': card['layout'], 'template': card['template'], **result},
                                  ensure_ascii=False) + '\n')

    subprocess.run(['node', os.path.join(HERE, '../eval/cli.js'), '--dataset', args.dataset, '--split', args.split,
                    '--predictions', predictions, '--only-predicted', '--failures', args.failures,
                    '--report', os.path.join(args.out, 'report.json')], check=True)


if __name__ == '__main__':
    main()
