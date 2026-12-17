"""Card facts for a dataset split: the visual model's view of each card,
combined with the layout read from the lines the detector found
(layout/rules.py). Scored against Card Magician's answer keys.

    .venv/bin/python visual/predict.py --dataset data/datasets/mixed-v1 --split val \
        --lines data/detector/det-3/val-mixed-v1-crnn-4-lines.jsonl --model data/visual/vis-1 \
        --out data/visual/vis-1/facts-mixed-v1-val.jsonl

assembly/evaluate.py --facts takes the output in place of the answer keys'
layout, template, rarity and color indicator.
"""
import argparse
import json
import os
import sys
from collections import Counter, defaultdict
from multiprocessing import Pool

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from extract import COLORS, FACES, LAYOUTS, MARGIN, RARITIES, RENDERERS, WINDOWS, extract, found_lines  # noqa: E402
from nets import SmallNet, outputs  # noqa: E402

sys.path.insert(0, os.path.join(HERE, '../layout'))
from rules import card_facts, facts  # noqa: E402

sys.path.insert(0, os.path.join(HERE, '../detector'))
from data import WIDTH, image_scale  # noqa: E402


class VisualModel:
    def __init__(self, directory, device):
        checkpoint = torch.load(os.path.join(directory, 'model.pt'), map_location='cpu')
        self.device = device
        self.models = {}
        for task, state in checkpoint['models'].items():
            model = SmallNet(outputs(task))
            model.load_state_dict(state)
            self.models[task] = model.to(device).eval()

    @staticmethod
    def inputs(thumb, windows):
        """The model's inputs: the thumb, and each window less its margin."""
        my, mx = MARGIN['y'], MARGIN['x']
        return {'thumb': thumb, **{kind: pixels[my:pixels.shape[0] - my, mx:pixels.shape[1] - mx]
                                   for kind, pixels in windows.items()}}

    @torch.no_grad()
    def predict(self, cards):
        """cards: a list of inputs(); returns what each network says per card."""
        results = [{} for _ in cards]
        for task, model in self.models.items():
            have = [i for i, card in enumerate(cards) if task in card]
            if not have:
                continue
            images = torch.from_numpy(np.stack([cards[i][task] for i in have])).permute(0, 3, 1, 2).to(self.device)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = model(images).float().cpu()
            for i, row in zip(have, logits):
                if task == 'thumb':
                    results[i]['renderer'] = RENDERERS[row[:len(RENDERERS)].argmax()]
                    results[i]['layout'] = LAYOUTS[row[len(RENDERERS):].argmax()]
                elif task == 'rarity':
                    results[i]['rarity'] = RARITIES[row.argmax()]
                elif task == 'indicator':
                    results[i]['indicator'] = (row > 0).int().tolist()
                else:
                    results[i]['face'] = FACES[row.argmax()]
        return results


def key_truth(key):
    """The facts an answer key gives, in card_facts() form."""
    fields = key['fields']
    return {'layout': key['layout'], 'template': key['template'], 'rarity': fields.get('rarity'),
            'colorIndicator': fields.get('colorIndicator') or None}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', default='val')
    parser.add_argument('--lines', required=True, help='found lines (detector/evaluate.py --lines-out)')
    parser.add_argument('--model', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--batch', type=int, default=256)
    args = parser.parse_args()

    with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
        rows = [json.loads(line) for line in file if line.strip()]
    lines = found_lines(args.lines)
    model = VisualModel(args.model, torch.device('cuda'))
    counts = defaultdict(Counter)
    tasks = [(os.path.join(args.dataset, row['image']), lines.get(row['image'], [])) for row in rows]
    with Pool(args.workers) as pool, open(args.out, 'w') as out:
        for start in range(0, len(rows), args.batch):
            chunk = rows[start:start + args.batch]
            extracted = pool.map(extract, tasks[start:start + args.batch], chunksize=8)
            visual = model.predict([VisualModel.inputs(thumb, windows) for thumb, windows, _ in extracted])
            for row, seen in zip(chunk, visual):
                path = os.path.join(args.dataset, row['image'])
                scale = image_scale(path)
                scaled = [{**line, **{k: line[k] * scale for k in ('baseline', 'left', 'right', 'em')}}
                          for line in lines.get(row['image'], [])]
                found = card_facts(facts(scaled), seen)
                record = {'image': row['image'], **found, 'visual': seen}
                out.write(json.dumps(record, ensure_ascii=False) + '\n')
                source = row['image'].split('/')[1] if row['image'].startswith('runs/') else 'all'
                expected_renderer = row.get('renderer') or 'card-magician'
                counts[source]['cards'] += 1
                counts[source]['rendererErrors'] += found['renderer'] != expected_renderer
                if row.get('key'):
                    truth = key_truth(row['key'])
                    wrong = [field for field in truth if truth[field] != found[field]]
                    for field in truth:
                        counts[source][f'{field}Errors'] += field in wrong
                    counts[source]['cardsWrong'] += bool(wrong)
    for source, c in sorted(counts.items()):
        print(f"{source:20} {c['cards']:5} cards: " + ', '.join(f'{k} {v}' for k, v in sorted(c.items()) if k != 'cards'))


if __name__ == '__main__':
    main()
