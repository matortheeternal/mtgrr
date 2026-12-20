"""Trains the visual model (nets.py) on visual/extract.py's images, one network
at a time, and scores it on val per source: with windows anchored on the
labelled lines, and on the lines the detector found.

    .venv/bin/python visual/train.py --data data/visual/mixed-v1 --out data/visual/vis-1
    .venv/bin/python visual/train.py --data data/visual/mixed-v2,data/visual/wm-v1 --tasks thumb,watermark \
        --base data/visual/vis-1 --out data/visual/vis-2

--data takes several extracted folders, used together. With --base, the
networks not trained (--tasks) are copied from that model.

It is built to retrain in minutes when frames change: the images are cut
once, and each network is small.
"""
import argparse
import json
import os
import sys
import time
from collections import Counter, defaultdict

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from extract import (COLORS, FACES, FRAME_COLORS, FRAMES, LAYOUTS, MARGIN, RARITIES, RENDERERS, THUMB,  # noqa: E402
                     UNKNOWN, WATERMARKS, WINDOWS, frame_of, same_renderer, same_watermark)  # noqa: E402
from nets import SmallNet, outputs, read_thumb  # noqa: E402

THUMB_SHIFT = 4  # px of random shift for thumbnails in training
IGNORE = -100  # a frame style target where the card has none of FRAMES
# Training draws these cards more often: they are rare and their mistakes count.
WEIGHTS = {'layout': 20.0, 'clear': 10.0, 'indicator': 4.0, 'watermark': 3.0}


def usable(task, record):
    if task == 'thumb':
        return True
    if task not in record['windows']:
        return False
    return task != 'rarity' or record['rarity'] is not None


def weight(task, record):
    if task == 'thumb' and record['layout'] != 'normal':
        return WEIGHTS['layout']
    if task == 'thumb' and record.get('clear'):
        return WEIGHTS['clear']
    if task == 'watermark' and record.get('watermark', 'none') != 'none':
        return WEIGHTS['watermark']
    if task == 'indicator' and any(record['indicator']):
        return WEIGHTS['indicator']
    return 1.0


def target(task, record):
    if task == 'thumb':
        frame = FRAMES.index(record['frame']) if record['frame'] else IGNORE
        colors = record.get('frameColor') or [UNKNOWN] * len(FRAME_COLORS)
        return [RENDERERS.index(record['renderer']), LAYOUTS.index(record['layout']), record.get('clear', 0), frame,
                *colors]
    if task == 'watermark':
        return WATERMARKS.index(record.get('watermark', 'none'))
    if task == 'rarity':
        return RARITIES.index(record['rarity'])
    if task == 'indicator':
        return record['indicator']
    return FACES.index(record['face'])


class Split:
    """A split of one or more extracted folders (comma-separated), read as one."""

    def __init__(self, directories, name):
        self.records, self.parts = [], []
        for directory in directories.split(','):
            if not os.path.exists(os.path.join(directory, f'{name}.jsonl')):
                continue
            with open(os.path.join(directory, f'{name}.jsonl')) as file:
                records = [json.loads(line) for line in file]
            for record in records:
                record['frame'] = frame_of(record.get('template'))
            arrays = {task: np.load(os.path.join(directory, f'{name}-{task}.npy'), mmap_mode='r')
                      for task in ('thumb', *WINDOWS) if os.path.exists(os.path.join(directory, f'{name}-{task}.npy'))}
            self.parts.append((len(self.records), arrays))
            self.records += records
        self.starts = np.array([start for start, _ in self.parts])

    def rows(self, task, indices):
        """The stored images at these indices, in their order."""
        indices = np.asarray(indices)
        part = np.searchsorted(self.starts, indices, side='right') - 1
        result = None
        for which in np.unique(part):
            start, arrays = self.parts[which]
            chosen = np.nonzero(part == which)[0]
            local = indices[chosen] - start
            order = np.argsort(local)  # memmap reads in file order
            rows = np.asarray(arrays[task][local[order]])[np.argsort(order)]
            if result is None:
                result = np.empty((len(indices), *rows.shape[1:]), rows.dtype)
            result[chosen] = rows
        return result

    def batch(self, task, indices, train, rng):
        """uint8 images N x 3 x H x W: windows less their margin, offset at
        random in training and centred otherwise."""
        rows = self.rows(task, indices)
        if task == 'thumb':
            if not train:
                return torch.from_numpy(rows).permute(0, 3, 1, 2)
            padded = np.pad(rows, ((0, 0), (THUMB_SHIFT,) * 2, (THUMB_SHIFT,) * 2, (0, 0)), mode='edge')
            dy, dx = rng.integers(0, 2 * THUMB_SHIFT + 1, (2, len(rows)))
            crops = [padded[i, y:y + THUMB[1], x:x + THUMB[0]] for i, (y, x) in enumerate(zip(dy, dx))]
        else:
            my, mx = MARGIN['y'], MARGIN['x']
            height, width = rows.shape[1] - 2 * my, rows.shape[2] - 2 * mx
            if train:
                dy, dx = rng.integers(0, 2 * my + 1, len(rows)), rng.integers(0, 2 * mx + 1, len(rows))
            else:
                dy, dx = np.full(len(rows), my), np.full(len(rows), mx)
            crops = [rows[i, y:y + height, x:x + width] for i, (y, x) in enumerate(zip(dy, dx))]
        return torch.from_numpy(np.stack(crops)).permute(0, 3, 1, 2)


def augment(images, generator):
    """Brightness and contrast jitter, and for some batches a loss of
    resolution, as when a card is saved small and scaled up again."""
    images = images.float()
    n = images.shape[0]
    gain = 1 + (torch.rand(n, 1, 1, 1, device=images.device, generator=generator) - 0.5) * 0.2
    shift = (torch.rand(n, 1, 1, 1, device=images.device, generator=generator) - 0.5) * 20
    images = (images - 128) * gain + 128 + shift
    if torch.rand(1, generator=generator, device=images.device).item() < 0.3:
        factor = 0.5 + 0.4 * torch.rand(1, generator=generator, device=images.device).item()
        size = images.shape[2:]
        small = F.interpolate(images, scale_factor=factor, mode='bilinear', antialias=True)
        images = F.interpolate(small, size=size, mode='bilinear')
    return images.clamp(0, 255)


def loss_of(task, logits, targets):
    if task == 'thumb':
        renderer, layout = logits[:, :len(RENDERERS)], logits[:, len(RENDERERS):len(RENDERERS) + len(LAYOUTS)]
        clear = logits[:, len(RENDERERS) + len(LAYOUTS)]
        start = len(RENDERERS) + len(LAYOUTS) + 1
        frame = logits[:, start:start + len(FRAMES)]
        known = targets[:, 3] != IGNORE
        frame_loss = F.cross_entropy(frame[known], targets[known, 3]) if known.any() else frame.sum() * 0
        colors, color_targets = logits[:, start + len(FRAMES):], targets[:, 4:]
        shown = color_targets != UNKNOWN
        color_loss = (F.binary_cross_entropy_with_logits(colors[shown], color_targets[shown].float())
                      if shown.any() else colors.sum() * 0)
        return (F.cross_entropy(renderer, targets[:, 0]) + F.cross_entropy(layout, targets[:, 1])
                + F.binary_cross_entropy_with_logits(clear, targets[:, 2].float()) + frame_loss + color_loss)
    if task == 'indicator':
        return F.binary_cross_entropy_with_logits(logits, targets.float())
    return F.cross_entropy(logits, targets)


def train_task(task, split, args, device):
    indices = [i for i, record in enumerate(split.records) if usable(task, record)]
    weights = torch.tensor([weight(task, split.records[i]) for i in indices], dtype=torch.float)
    targets = torch.tensor([target(task, split.records[i]) for i in indices])
    model = SmallNet(outputs(task)).to(device)
    steps = max(1, len(indices) // args.batch_size)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, args.lr, total_steps=args.epochs * steps, pct_start=0.1)
    rng = np.random.default_rng(args.seed)
    generator = torch.Generator(device=device).manual_seed(args.seed)
    sampler = torch.Generator().manual_seed(args.seed)
    start = time.time()
    model.train()
    for epoch in range(1, args.epochs + 1):
        total = 0.0
        for _ in range(steps):
            picks = torch.multinomial(weights, args.batch_size, replacement=True, generator=sampler)
            images = split.batch(task, [indices[i] for i in picks.tolist()], True, rng).to(device, non_blocking=True)
            images = augment(images, generator)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = model(images)
            loss = loss_of(task, logits.float(), targets[picks].to(device))
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
            schedule.step()
            total += loss.item()
        print(f'  {task} epoch {epoch}: loss {total / steps:.4f}', flush=True)
    seconds = time.time() - start
    print(f'{task}: {len(indices)} cards, {sum(p.numel() for p in model.parameters()) / 1e3:.0f}k parameters, '
          f'{seconds:.0f}s', flush=True)
    return model, seconds


@torch.no_grad()
def predict(models, split, device, batch_size=512):
    """Per card: what each network says, where it has its input."""
    results = [dict() for _ in split.records]
    for task, model in models.items():
        model.eval()
        indices = [i for i, record in enumerate(split.records) if task == 'thumb' or task in record['windows']]
        for start in range(0, len(indices), batch_size):
            chunk = indices[start:start + batch_size]
            images = split.batch(task, chunk, False, None).to(device)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = model(images).float()
            for index, row in zip(chunk, logits.cpu()):
                if task == 'thumb':
                    results[index].update(read_thumb(row))
                elif task == 'watermark':
                    results[index]['watermark'] = WATERMARKS[row.argmax()]
                elif task == 'rarity':
                    results[index]['rarity'] = RARITIES[row.argmax()]
                elif task == 'indicator':
                    results[index]['indicator'] = (row > 0).int().tolist()
                else:
                    results[index]['face'] = FACES[row.argmax()]
    return results


FIELDS = ('renderer', 'layout', 'clear', 'frame', 'frameColor', 'rarity', 'indicator', 'face', 'watermark')



def score(split, predictions):
    """Errors per source and field, and cards with any error."""
    counts = defaultdict(Counter)
    errors = []
    for record, predicted in zip(split.records, predictions):
        source = record['source']
        wrong = []
        for field in FIELDS:
            if field not in predicted or record.get(field) is None:
                continue
            counts[source][f'{field}Scored'] += 1
            if field == 'watermark':
                same = same_watermark(predicted[field], record[field])
            elif field == 'renderer':
                same = same_renderer(predicted[field], record[field], record.get('template'))
            elif field == 'frameColor':
                same = all(want in (UNKNOWN, got) for want, got in zip(record[field], predicted[field]))
            else:
                same = predicted[field] == record[field]
            if not same:
                counts[source][f'{field}Errors'] += 1
                wrong.append(field)
        counts[source]['cards'] += 1
        counts[source]['cardsWrong'] += bool(wrong)
        if wrong:
            errors.append({'image': record['image'], 'wrong': wrong,
                           'expected': {field: record[field] for field in wrong},
                           'predicted': {field: predicted[field] for field in wrong}})
    return {source: dict(c) for source, c in sorted(counts.items())}, errors


def summary(by_source):
    lines = []
    for source, c in by_source.items():
        parts = [f"{field} {c.get(field + 'Errors', 0)}/{c[field + 'Scored']}" for field in FIELDS
                 if c.get(field + 'Scored')]
        lines.append(f"  {source:20} {c['cards']:5} cards, {c['cardsWrong']} wrong: " + ', '.join(parts))
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--tasks', default='thumb,rarity,indicator,face,watermark')
    parser.add_argument('--base', help='a trained model to copy the networks not trained from')
    parser.add_argument('--epochs', type=int, default=12)
    parser.add_argument('--batch-size', type=int, default=256)
    parser.add_argument('--lr', type=float, default=2e-3)
    parser.add_argument('--seed', type=int, default=0)
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    device = torch.device('cuda')
    os.makedirs(args.out, exist_ok=True)

    train = Split(args.data, 'train')
    models, seconds = {}, {}
    if args.base:
        for task, state in torch.load(os.path.join(args.base, 'model.pt'), map_location='cpu')['models'].items():
            models[task] = SmallNet(state['head.weight'].shape[0])
            models[task].load_state_dict(state)
            models[task].to(device)
    for task in filter(None, args.tasks.split(',')):  # --tasks '' --base: scores the base model
        models[task], seconds[task] = train_task(task, train, args, device)
    torch.save({'models': {task: model.state_dict() for task, model in models.items()},
                'config': {**vars(args), 'renderers': RENDERERS, 'layouts': LAYOUTS, 'rarities': RARITIES,
                           'colors': COLORS, 'frameColors': FRAME_COLORS, 'faces': FACES, 'frames': FRAMES, 'watermarks': WATERMARKS, 'windows': WINDOWS,
                           'margin': MARGIN, 'thumb': THUMB}},
               os.path.join(args.out, 'model.pt'))

    report = {'seconds': seconds}
    for name in ('val', 'val-found'):
        if not os.path.exists(os.path.join(args.data, f'{name}.jsonl')):
            continue
        split = Split(args.data, name)
        by_source, errors = score(split, predict(models, split, device))
        report[name] = by_source
        with open(os.path.join(args.out, f'{name}-errors.jsonl'), 'w') as file:
            for error in errors:
                file.write(json.dumps(error, ensure_ascii=False) + '\n')
        print(f'{name}:\n{summary(by_source)}', flush=True)
    with open(os.path.join(args.out, 'report.json'), 'w') as file:
        json.dump(report, file, indent=2)


if __name__ == '__main__':
    main()
