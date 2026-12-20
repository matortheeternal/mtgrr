"""A fixed sample of a dataset split for quick checks, stratified by source,
template and layout: every card of a small stratum, a seeded draw of
--per-stratum cards from a large one, and the cards listed in --include
(say, those wrong in the last full run). Read it with
`python -m training.pipeline.read --dataset D --sample FILE`.

    .venv/bin/python eval/sample.py data/datasets/mixed-v3r --out eval/samples/mixed-v3r-val.txt \
        [--split val] [--per-stratum 25] [--include wrong.txt]"""
import argparse
import collections
import json
import os
import random


def stratum(row):
    key = row.get('key') or {}
    template = key.get('template') or row.get('stylesheet') or row.get('template')
    return row['image'].split('/')[1], template, key.get('layout') or row.get('layout')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('dataset')
    parser.add_argument('--out', required=True)
    parser.add_argument('--split', default='val')
    parser.add_argument('--per-stratum', type=int, default=25)
    parser.add_argument('--include', help='images to add, one per line')
    parser.add_argument('--seed', default='mtgrr-sample')
    args = parser.parse_args()

    with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
        rows = [json.loads(line) for line in file if line.strip()]
    strata = collections.defaultdict(list)
    for row in rows:
        strata[stratum(row)].append(row['image'])
    rng = random.Random(args.seed)
    chosen = set()
    for key in sorted(strata, key=str):
        images = sorted(strata[key])
        chosen.update(images if len(images) <= args.per_stratum else rng.sample(images, args.per_stratum))
    if args.include:
        known = {row['image'] for row in rows}
        with open(args.include) as file:
            chosen.update(line.strip() for line in file if line.strip() in known)
    ordered = [row['image'] for row in rows if row['image'] in chosen]
    os.makedirs(os.path.dirname(args.out) or '.', exist_ok=True)
    with open(args.out, 'w') as file:
        file.write(''.join(image + '\n' for image in ordered))
    print(f'{len(ordered)} of {len(rows)} cards, {len(strata)} strata')


if __name__ == '__main__':
    main()
