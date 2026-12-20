"""Builds the mixed-renderer dataset: index and lines for its splits that
point into the Card Magician dataset and the MSE and Card Conjurer runs
through links under runs/, so nothing is copied.

    .venv/bin/python harness/dataset/mixed.py data/datasets/mixed-v2

The output folder's name picks the source list (SETS). Image paths become
runs/<source>/<path in the source>. Index rows keep their own fields (Card
Magician's answer keys) plus `source` and `renderer`. Images whose text
lines overlap are left out (harness/dataset/overlaps.py), and from mixed-v4
on so are those whose rules text is set as flavor text
(harness/dataset/rules_flavor.py).
"""
import json
import os
import sys

import rules_flavor
from overlaps import describe, flagged_images

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
CM3 = 'data/datasets/cm-m15-v3'
CC = 'data/card-conjurer'
# source name -> (renderer, directory, {split: split file name in that directory}[, keep])
# keep: {image path prefix: how many of its images to keep (None for all)};
# images under no listed prefix are left out.
V1 = {
    'cm': ('card-magician', CM3, {'train': 'train', 'val': 'val'}),
    'mse-7k-x2': ('mse', 'data/mse/train-7k-x2', {'train': 'train'}),
    'mse-3k-x1-up': ('mse', 'data/mse/train-3k-x1-up', {'train': 'train'}),
    'mse-1500-ws-x2': ('mse', 'data/mse/train-1500-ws-x2', {'train': 'train'}),
    'mse-val-700-x2': ('mse', 'data/mse/val-700-x2', {'val': 'val'}),
    'mse-val-300-x1-up': ('mse', 'data/mse/val-300-x1-up', {'val': 'val'}),
    'cc-9k': ('card-conjurer', f'{CC}/train-9k', {'train': 'train'}),
    'cc-1k-cpu': ('card-conjurer', f'{CC}/train-1k-cpu', {'train': 'train'}),
    'cc-1k-native': ('card-conjurer', f'{CC}/train-1k-native', {'train': 'train'}),
    'cc-val-800': ('card-conjurer', f'{CC}/val-800', {'val': 'val'}),
    'cc-val-100-cpu': ('card-conjurer', f'{CC}/val-100-cpu', {'val': 'val'}),
    'cc-val-100-native': ('card-conjurer', f'{CC}/val-100-native', {'val': 'val'}),
}
# mixed-v2: every Card Magician template (cm-v4), 10k v3 faces kept (all the
# rare-text run, 5k of the main run), and v1's MSE and Card Conjurer runs plus
# new ones with the new styles, frames and footers.
V2 = {
    'cm': ('card-magician', 'data/datasets/cm-v4', {'train': 'train', 'val': 'val', 'test': 'test'}),
    'cm3': ('card-magician', CM3, {'train': 'train'}, {'runs/train-rare/': None, 'runs/train/': 5000}),
    **{name: source for name, source in V1.items() if name != 'cm'},
}
for split in ('train', 'val', 'test'):
    for name, directory in {
        'mse-v4-{}-x2': 'data/mse/v4-{}-x2',
        'mse-v4-{}-x1-up': 'data/mse/v4-{}-x1-up',
        'cc-v4-{}': f'{CC}/v4-{{}}',
        'cc-v4-{}-native': f'{CC}/v4-{{}}-native',
    }.items():
        V2[name.format(split)] = ('card-conjurer' if name.startswith('cc') else 'mse', directory.format(split), {split: split})
# mixed-v3: mixed-v2 with Card Magician re-rendered (cm-v5: visible
# watermarks, 3% Phyrexian designs, keyword postText on every saga creature,
# plus Phyrexian-heavy and saga creature runs), MSE new/new-token re-rendered
# in place, and small Phyrexian-heavy MSE and Card Conjurer runs.
V3 = {**V2, 'cm': ('card-magician', 'data/datasets/cm-v5', {'train': 'train', 'val': 'val', 'test': 'test'})}
for split in ('train', 'val'):
    V3[f'mse-v5-phx-{split}-x2'] = ('mse', f'data/mse/v5-phx-{split}-x2', {split: split})
    V3[f'cc-v5-phx-{split}'] = ('card-conjurer', f'{CC}/v5-phx-{split}', {split: split})
# mixed-v3r: mixed-v3's val and test with Card Magician's runs re-rendered
# at c89c6530 (set symbol outline outside the shape; same designs, art and
# symbols: cm-v6), for scoring only. Kept like mixed-v3 otherwise.
SCORED = ('val', 'test')
V3R = {name: (renderer, directory, {split: splits[split] for split in SCORED if split in splits}, *keep)
       for name, (renderer, directory, splits, *keep) in V3.items() if any(split in splits for split in SCORED)}
V3R['cm'] = ('card-magician', 'data/datasets/cm-v6', {split: split for split in SCORED})
SETS = {'mixed-v1': V1, 'mixed-v2': V2, 'mixed-v3': V3, 'mixed-v3r': V3R}
# Sets built before rules set as flavor text was left out; rebuilding them
# keeps their images.
KEEP_RULES_FLAVOR = {'mixed-v1', 'mixed-v2', 'mixed-v3', 'mixed-v3r'}


def rows(path):
    with open(path) as file:
        return [json.loads(line) for line in file if line.strip()]


def main():
    out = os.path.abspath(sys.argv[1])
    for folder in ('runs', 'index', 'lines'):
        os.makedirs(os.path.join(out, folder), exist_ok=True)
    sources = SETS[os.path.basename(out)]
    splits_used = {split for source in sources.values() for split in source[2]}
    index = {split: [] for split in ('train', 'val', 'test') if split in splits_used}
    lines = {split: [] for split in index}
    for name, (renderer, directory, splits, *keep) in sources.items():
        keep = keep[0] if keep else None
        source = os.path.join(ROOT, directory)
        link = os.path.join(out, 'runs', name)
        if not os.path.lexists(link):
            os.symlink(os.path.relpath(source, os.path.dirname(link)), link)
        for split, file in splits.items():
            kept = set()
            taken = {}
            for row in rows(os.path.join(source, 'index', f'{file}.jsonl')):
                if keep is not None:
                    prefix = next((prefix for prefix in keep if row['image'].startswith(prefix)), None)
                    if prefix is None or (keep[prefix] is not None and taken.get(prefix, 0) >= keep[prefix]):
                        continue
                    taken[prefix] = taken.get(prefix, 0) + 1
                kept.add(row['image'])
                index[split].append({**row, 'image': f'runs/{name}/{row["image"]}', 'source': name, 'renderer': renderer})
            for line in rows(os.path.join(source, 'lines', f'{file}.jsonl')):
                if line['image'] in kept:
                    lines[split].append({**line, 'image': f'runs/{name}/{line["image"]}'})
            print(f'{name} {split}: {len(kept)} images')
    # Images whose text lines overlap (harness/dataset/overlaps.py) are left
    # out; <out>/overlaps/<split>.jsonl lists them with the lines involved.
    os.makedirs(os.path.join(out, 'overlaps'), exist_ok=True)
    for split in index:
        flagged = flagged_images(lines[split])
        index[split] = [row for row in index[split] if row['image'] not in flagged]
        lines[split] = [line for line in lines[split] if line['image'] not in flagged]
        with open(os.path.join(out, 'overlaps', f'{split}.jsonl'), 'w') as file:
            file.writelines(json.dumps({'image': image, 'pairs': describe(pairs)}, ensure_ascii=False) + '\n'
                            for image, pairs in sorted(flagged.items()))
        print(f'{split}: {len(flagged)} images with overlapping text left out')
        if os.path.basename(out) not in KEEP_RULES_FLAVOR:
            ruled = rules_flavor.flagged_images(lines[split])
            index[split] = [row for row in index[split] if row['image'] not in ruled]
            lines[split] = [line for line in lines[split] if line['image'] not in ruled]
            with open(os.path.join(out, 'overlaps', f'{split}-rules-flavor.jsonl'), 'w') as file:
                file.writelines(json.dumps({'image': image, 'flavorText': text}, ensure_ascii=False) + '\n'
                                for image, text in sorted(ruled.items()))
            print(f'{split}: {len(ruled)} images with rules text set as flavor left out')
        with open(os.path.join(out, 'index', f'{split}.jsonl'), 'w') as file:
            file.writelines(json.dumps(row, ensure_ascii=False) + '\n' for row in index[split])
        with open(os.path.join(out, 'lines', f'{split}.jsonl'), 'w') as file:
            file.writelines(json.dumps(line, ensure_ascii=False) + '\n' for line in lines[split])
        print(f'{split}: {len(index[split])} images, {len(lines[split])} lines')


if __name__ == '__main__':
    main()
