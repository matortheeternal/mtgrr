"""Trains the line detector on a dataset's card images and line labels, and
saves the dataset's text masks (masks.py) beside it.

    .venv/bin/python -m training.detector.train --dataset <dir> --out data/detector/det-1

--base starts from an earlier detector: every weight is copied, and regions
added since (appended to REGIONS) start from zero in the output layer.
Batches hold views of one orientation (upright cards, or cards turned on
their side for rotated text), as their sizes differ.
"""
import argparse
import json
import math
import os
import random
import time

import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import DataLoader, Sampler

from training.detector import masks
from training.detector.data import REGIONS, Cards
from training.detector.model import Detector, split_outputs


def losses(outputs, core, offset, size, region):
    core_logit, offset_out, size_out, region_out = split_outputs(outputs)
    bce = F.binary_cross_entropy_with_logits(core_logit, core)
    probability = torch.sigmoid(core_logit)
    dice = 1 - (2 * (probability * core).sum() + 1) / (probability.sum() + core.sum() + 1)
    on = core > 0.5
    count = on.sum().clamp(min=1)
    offset_loss = (F.smooth_l1_loss(offset_out, offset, reduction='none', beta=0.05) * on).sum() / count
    size_loss = (F.smooth_l1_loss(size_out, size, reduction='none', beta=0.05) * on).sum() / count
    region_loss = F.cross_entropy(region_out, region, ignore_index=-1)
    total = bce + dice + offset_loss + size_loss + 0.5 * region_loss
    return total, {'bce': bce.item(), 'dice': dice.item(), 'offset': offset_loss.item(),
                   'size': size_loss.item(), 'region': region_loss.item()}


class ShapeBatches(Sampler):
    """Shuffled batches of items that share a shape (Cards.shapes())."""

    def __init__(self, shapes, batch_size, shuffle, drop_last, seed=0):
        self.groups = {}
        for index, shape in enumerate(shapes):
            self.groups.setdefault(shape, []).append(index)
        self.batch_size, self.shuffle, self.drop_last = batch_size, shuffle, drop_last
        self.random = random.Random(seed)

    def batches(self):
        batches = []
        for indices in self.groups.values():
            indices = list(indices)
            if self.shuffle:
                self.random.shuffle(indices)
            for start in range(0, len(indices), self.batch_size):
                batch = indices[start:start + self.batch_size]
                if len(batch) == self.batch_size or not self.drop_last:
                    batches.append(batch)
        if self.shuffle:
            self.random.shuffle(batches)
        return batches

    def __iter__(self):
        return iter(self.batches())

    def __len__(self):
        sizes = [len(indices) for indices in self.groups.values()]
        if self.drop_last:
            return sum(size // self.batch_size for size in sizes)
        return sum(-(-size // self.batch_size) for size in sizes)


def warm_start(model, path):
    """Copies an earlier detector's weights; its regions must be a prefix of
    the model's. New region outputs start at zero."""
    checkpoint = torch.load(path, map_location='cpu', weights_only=False)
    old_regions = checkpoint['config'].get('regions')
    if model.regions[:len(old_regions)] != old_regions:
        raise SystemExit(f'--base regions {old_regions} are not a prefix of {model.regions}')
    state = model.state_dict()
    for key, value in checkpoint['model'].items():
        if state[key].shape == value.shape:
            state[key] = value
        else:  # the output layer: 3 maps + regions
            state[key] = torch.zeros_like(state[key])
            state[key][:value.shape[0]] = value
    model.load_state_dict(state)
    print(f'warm start from {path} ({len(old_regions)} of {len(model.regions)} regions)', flush=True)


@torch.no_grad()
def validate(model, loader, device):
    model.eval()
    totals, batches = {}, 0
    for image, *maps in loader:
        image = image.to(device, non_blocking=True).contiguous(memory_format=torch.channels_last)
        maps = [m.to(device, non_blocking=True) for m in maps]
        with torch.autocast('cuda', dtype=torch.bfloat16):
            outputs = model(image)
        _, parts = losses(outputs.float(), *maps)
        for key, value in parts.items():
            totals[key] = totals.get(key, 0) + value
        batches += 1
    model.train()
    return {key: value / batches for key, value in totals.items()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--epochs', type=int, default=6)
    parser.add_argument('--batch-size', type=int, default=8)
    parser.add_argument('--lr', type=float, default=2e-3)
    parser.add_argument('--workers', type=int, default=5)
    parser.add_argument('--width', type=int, default=32)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--base', help='an earlier detector checkpoint to start from')
    parser.add_argument('--warmup', type=float, default=0.1, help='share of steps the learning rate rises')
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    os.makedirs(args.out, exist_ok=True)
    device = torch.device('cuda')

    masks.save(masks.build(args.dataset), os.path.join(args.out, 'masks.npz'))
    train = Cards(args.dataset, 'train')
    val = Cards(args.dataset, 'val')
    print(f'{len(train)} train views, {len(val)} val views', flush=True)
    loader = DataLoader(train, batch_sampler=ShapeBatches(train.shapes(), args.batch_size, True, True, args.seed),
                        num_workers=args.workers, pin_memory=True, persistent_workers=True)
    val_loader = DataLoader(val, batch_sampler=ShapeBatches(val.shapes(), args.batch_size, False, False),
                            num_workers=args.workers)
    model = Detector(args.width)
    if args.base:
        warm_start(model, args.base)
    model = model.to(device, memory_format=torch.channels_last)
    print(f'{sum(p.numel() for p in model.parameters()) / 1e6:.1f}M parameters', flush=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, args.lr, total_steps=args.epochs * len(loader),
                                                   pct_start=args.warmup)
    config = {**vars(args), 'regions': REGIONS}
    history = []
    best = math.inf
    for epoch in range(1, args.epochs + 1):
        start = time.time()
        total = 0.0
        for step, (image, *maps) in enumerate(loader, 1):
            image = image.to(device, non_blocking=True).contiguous(memory_format=torch.channels_last)
            maps = [m.to(device, non_blocking=True) for m in maps]
            with torch.autocast('cuda', dtype=torch.bfloat16):
                outputs = model(image)
            loss, _ = losses(outputs.float(), *maps)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            optimizer.step()
            schedule.step()
            total += loss.item()
            if step % 500 == 0:
                print(f'  epoch {epoch} step {step}/{len(loader)} loss {total / step:.4f}', flush=True)
        seconds = time.time() - start
        metrics = validate(model, val_loader, device)
        record = {'epoch': epoch, 'loss': total / len(loader), 'seconds': round(seconds), 'val': metrics}
        history.append(record)
        print(f'epoch {epoch}: loss {record["loss"]:.4f}, {seconds:.0f}s; val '
              + ', '.join(f'{k} {v:.4f}' for k, v in metrics.items()), flush=True)
        checkpoint = {'model': model.state_dict(), 'config': config, 'epoch': epoch}
        torch.save(checkpoint, os.path.join(args.out, 'last.pt'))
        score = sum(metrics.values())
        if score < best:
            best = score
            torch.save(checkpoint, os.path.join(args.out, 'best.pt'))
        with open(os.path.join(args.out, 'history.json'), 'w') as file:
            json.dump({'config': config, 'history': history}, file, indent=2)


if __name__ == '__main__':
    main()
