"""Trains the line recognizer on ground-truth line crops and measures it on
val after every epoch.

    .venv/bin/python recognizer/train.py --lines data/lines/cm-m15-v1 --out data/recognizer/crnn-1
"""
import argparse
import json
import math
import os
import time
from collections import Counter, defaultdict

import torch
from torch import nn
from torch.utils.data import DataLoader

from data import LineCrops, Vocabulary, WidthBatches, collate, read_lines
from model import CRNN, greedy_decode

# Text regions whose errors are not primary-field errors: flavor text, and
# reminder text Card Magician writes itself.
SECONDARY = ('/flavor', '/pre')


def edit_distance(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        current = [i]
        for j, y in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (x != y)))
        previous = current
    return previous[-1]


def feasible(line, target, stride):
    """CTC needs a frame per token, plus a blank between repeated tokens."""
    repeats = sum(1 for a, b in zip(target, target[1:]) if a == b)
    return line['width'] // stride >= len(target) + repeats


def evaluate(model, dataset, device, batch_size=128):
    model.eval()
    loader = DataLoader(dataset, batch_sampler=WidthBatches([l['width'] for l in dataset.lines], batch_size, False),
                        collate_fn=collate, num_workers=4)
    predictions = [None] * len(dataset)
    with torch.no_grad(), torch.autocast('cuda', dtype=torch.bfloat16):
        for images, widths, _, _, indices in loader:
            logits = model(images.to(device, non_blocking=True)).float()
            for index, ids in zip(indices.tolist(), greedy_decode(logits, model.frames(widths))):
                predictions[index] = ids
    tokens = edits = wrong = 0
    regions = defaultdict(Counter)
    image_errors = defaultdict(int)
    images = set()
    errors = []
    for line, target, predicted in zip(dataset.lines, dataset.targets, predictions):
        images.add(line['image'])
        region = line['region'].split('.')[-1]
        distance = 0 if predicted == target else edit_distance(target, predicted)
        tokens += len(target)
        edits += distance
        regions[region]['lines'] += 1
        if distance:
            wrong += 1
            regions[region]['wrong'] += 1
            if not line['region'].endswith(SECONDARY):
                image_errors[line['image']] += 1
            errors.append({'image': line['image'], 'region': line['region'], 'expected': line['text'],
                           'predicted': dataset.vocabulary.decode(predicted), 'edits': distance})
    model.train()
    return {
        'lines': len(dataset), 'wrongLines': wrong, 'tokens': tokens, 'edits': edits,
        'tokenErrorRate': edits / max(tokens, 1),
        'images': len(images), 'imagesWithPrimaryErrors': len(image_errors),
        'primaryErrorsPer100Images': 100 * len(image_errors) / max(len(images), 1),
        'regions': {region: dict(counts) for region, counts in sorted(regions.items())},
        'errors': errors,
    }


def summary(metrics):
    return (f"lines {metrics['wrongLines']}/{metrics['lines']} wrong, token error rate "
            f"{metrics['tokenErrorRate'] * 100:.4f}%, images with primary reading errors "
            f"{metrics['imagesWithPrimaryErrors']}/{metrics['images']} "
            f"({metrics['primaryErrorsPer100Images']:.2f} per 100)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--lines', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--epochs', type=int, default=12)
    parser.add_argument('--batch-size', type=int, default=64)
    parser.add_argument('--lr', type=float, default=1e-3)
    parser.add_argument('--workers', type=int, default=5)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--stride', type=int, default=2)
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    os.makedirs(args.out, exist_ok=True)
    device = torch.device('cuda')

    train_lines = read_lines(os.path.join(args.lines, 'train'))
    vocabulary = Vocabulary.from_lines(train_lines)
    train = LineCrops(os.path.join(args.lines, 'train'), vocabulary, train_lines)
    keep = [i for i, (line, target) in enumerate(zip(train.lines, train.targets)) if feasible(line, target, args.stride)]
    dropped = len(train) - len(keep)
    train = LineCrops(train.directory, vocabulary, [train_lines[i] for i in keep])
    val = LineCrops(os.path.join(args.lines, 'val'), vocabulary)
    print(f'{len(train)} train lines ({dropped} too narrow for CTC dropped), {len(val)} val lines, '
          f'{len(vocabulary.tokens)} tokens', flush=True)

    model = CRNN(len(vocabulary.tokens), height=train.height, stride=args.stride).to(device)
    print(f'{sum(p.numel() for p in model.parameters()) / 1e6:.1f}M parameters', flush=True)
    sampler = WidthBatches([line['width'] for line in train.lines], args.batch_size, True, args.seed)
    loader = DataLoader(train, batch_sampler=sampler, collate_fn=collate, num_workers=args.workers,
                        pin_memory=True, persistent_workers=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, args.lr, total_steps=args.epochs * len(loader),
                                                   pct_start=0.1)
    ctc = nn.CTCLoss(blank=0, zero_infinity=True)
    config = {**vars(args), 'tokens': vocabulary.tokens, 'height': train.height, 'trainLines': len(train),
              'droppedLines': dropped}
    history = []
    # The checkpoint kept is the one with the fewest val images with primary
    # reading errors (then fewest edits); total edits alone let a few
    # unreadable lines decide.
    best = (math.inf, math.inf)
    for epoch in range(1, args.epochs + 1):
        start = time.time()
        total = 0.0
        for step, (images, widths, targets, lengths, _) in enumerate(loader, 1):
            images = images.to(device, non_blocking=True)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = model(images)
            log_probs = logits.float().log_softmax(-1).transpose(0, 1)    # T x B x C
            loss = ctc(log_probs, targets, model.frames(widths), lengths)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            optimizer.step()
            schedule.step()
            total += loss.item()
            if step % 500 == 0:
                print(f'  epoch {epoch} step {step}/{len(loader)} loss {total / step:.4f}', flush=True)
        seconds = time.time() - start
        metrics = evaluate(model, val, device)
        record = {'epoch': epoch, 'loss': total / len(loader), 'seconds': round(seconds),
                  **{k: v for k, v in metrics.items() if k != 'errors'}}
        history.append(record)
        print(f'epoch {epoch}: loss {record["loss"]:.4f}, {seconds:.0f}s; val {summary(metrics)}', flush=True)
        checkpoint = {'model': model.state_dict(), 'config': config, 'epoch': epoch}
        torch.save(checkpoint, os.path.join(args.out, 'last.pt'))
        with open(os.path.join(args.out, f'val-errors-{epoch:02d}.jsonl'), 'w') as file:
            for error in metrics['errors']:
                file.write(json.dumps(error, ensure_ascii=False) + '\n')
        score = (metrics['imagesWithPrimaryErrors'], metrics['edits'])
        if score < best:
            best = score
            torch.save(checkpoint, os.path.join(args.out, 'best.pt'))
        with open(os.path.join(args.out, 'history.json'), 'w') as file:
            json.dump({'config': config, 'history': history}, file, indent=2, ensure_ascii=False)


if __name__ == '__main__':
    main()
