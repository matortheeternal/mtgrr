"""Scores the layout rules (rules.py) against the answer keys and template labels.

From the labelled lines (the oracle test, so every error is the rules' own):

    .venv/bin/python layout/evaluate.py --dataset data/datasets/cm-m15-v3 --out data/layout/oracle-cm-v3

From the lines the detector found (detector/evaluate.py --lines-out):

    .venv/bin/python layout/evaluate.py --dataset data/datasets/cm-m15-v3 \
        --lines data/detector/det-3/val-cm-v3-crnn-4-lines.jsonl --out data/layout/det-3-cm-v3

Truth: Card Magician cards have answer keys (template, layout, face symbol,
color indicator). MSE and Card Conjurer cards have only their source template,
so they are scored on family alone; none of them is double-faced.
"""
import argparse
import json
import os
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '../detector'))
from data import REGIONS, image_scale, read_split  # noqa: E402

sys.path.insert(0, HERE)
from rules import facts  # noqa: E402

TEMPLATE_FAMILIES = {
    'magic/M15/Main': 'main', 'magic/M15/Token': 'token', 'magic/M15/Walker': 'walker',
    'magic/M15/Saga': 'saga', 'magic/M15/SagaCreature': 'sagaCreature', 'magic/M15/Class': 'class',
    'magic/M15/Adventure': 'adventure', 'cc/m15Regular': 'main', 'mse/m15-altered': 'main',
    'mse/m15-mainframe-planeswalker': 'walker', 'mse/m15-saga': 'saga',
}


def truth(key, template, lines):
    """The expected facts, or None for a template the rules have no family
    for (Classic, M20, Battle and the rotated templates, for now)."""
    if (key['template'] if key else template) not in TEMPLATE_FAMILIES:
        return None
    if key:
        found = 'leveler' if key['layout'] == 'leveler' else TEMPLATE_FAMILIES[key['template']]
        # Card Magician's SagaCreature template draws no face symbol on
        # double-faced cards, so none is visible to find.
        drawn = bool(key['faceSymbol']) and key['template'] != 'magic/M15/SagaCreature'
        return {'family': found, 'faceSymbol': drawn,
                'colorIndicator': bool(key['fields'].get('colorIndicator'))}
    found = TEMPLATE_FAMILIES[template]
    if found == 'saga' and any(line['region'] == 'pt' for line in lines):
        found = 'sagaCreature'
    return {'family': found, 'faceSymbol': False}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', default='val')
    parser.add_argument('--lines', help='found lines (detector/evaluate.py --lines-out); default: the labels')
    parser.add_argument('--out', required=True)
    args = parser.parse_args()

    keys, sources = {}, {}
    with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
        for row in map(json.loads, file):
            keys[row['image']] = row.get('key')
    templates = {}
    with open(os.path.join(args.dataset, 'lines', f'{args.split}.jsonl')) as file:
        for line in map(json.loads, file):
            templates[line['image']] = line['template']
    labelled = {image: [{**line, 'region': REGIONS[line['region']]} for line in lines]
                for image, lines in read_split(args.dataset, args.split).items()}
    if args.lines:
        with open(args.lines) as file:
            images = {row['image']: row['lines'] for row in map(json.loads, file)}
    else:
        images = labelled

    counts = defaultdict(Counter)
    confusion = Counter()
    failures = []
    for image, lines in sorted(images.items()):
        source = image.split('/')[1] if image.startswith('runs/') else 'all'
        scale = image_scale(os.path.join(args.dataset, image))
        scaled = [{**line, **{k: line[k] * scale for k in ('baseline', 'left', 'right', 'em')}} for line in lines]
        found = facts(scaled)
        expected = truth(keys.get(image), templates[image], labelled.get(image, []))
        if expected is None:
            counts[source]['skipped'] += 1
            continue
        confusion[(expected['family'], found['family'])] += 1
        wrong = [field for field in ('family', 'faceSymbol', 'colorIndicator')
                 if field in expected and expected[field] != found[field]]
        for field in ('family', 'faceSymbol', 'colorIndicator'):
            if field in expected:
                counts[source][f'{field}Scored'] += 1
                counts[source][f'{field}Errors'] += field in wrong
        counts[source]['images'] += 1
        counts[source]['imagesWrong'] += bool(wrong)
        if wrong:
            failures.append({'image': image, 'wrong': wrong, 'expected': expected, 'found': found})

    report = {'dataset': args.dataset, 'split': args.split, 'lines': args.lines or 'labels',
              'bySource': {source: dict(c) for source, c in sorted(counts.items())},
              'confusion': {f'{a} -> {b}': n for (a, b), n in sorted(confusion.items()) if a != b}}
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, 'report.json'), 'w') as file:
        json.dump(report, file, indent=2)
    with open(os.path.join(args.out, 'failures.jsonl'), 'w') as file:
        for failure in failures:
            file.write(json.dumps(failure) + '\n')
    for source, c in sorted(counts.items()):
        parts = [f"{field} {c[field + 'Errors']}/{c[field + 'Scored']}"
                 for field in ('family', 'faceSymbol', 'colorIndicator') if c[field + 'Scored']]
        print(f"{source:20} {c['images']:6} images, {c['imagesWrong']} wrong ({100 * c['imagesWrong'] / c['images']:.2f} per 100): "
              + ', '.join(parts))
    print('confusions:', report['confusion'])


if __name__ == '__main__':
    main()
