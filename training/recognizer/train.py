"""Trains the line recognizer on ground-truth line crops and measures it on
val after every epoch. Framed train crops (crops.py --framed) are cut with
jittered frames, so the recognizer reads lines framed as a detector frames
them.

    .venv/bin/python -m training.recognizer.train --lines data/lines/cm-m15-v1 --out data/recognizer/crnn-1

A stopped run continues from its last epoch with the same arguments plus
--resume (append to its log: >> <out>/train.log).
"""
import argparse
import json
import math
import random
import os
import time
import warnings
from collections import Counter, defaultdict

# Batches change width all the time, which leaves PyTorch's default allocator
# holding about 2 GiB it can't reuse (10.1 GiB reserved for an 8.0 GiB peak on
# mixed-v1); expandable segments hold 8.4 GiB, leaving room for the desktop,
# which shares the GPU. Must be set before CUDA starts.
os.environ.setdefault('PYTORCH_CUDA_ALLOC_CONF', 'expandable_segments:True')

import torch  # noqa: E402
from torch import nn
from torch.utils.data import DataLoader

from training.recognizer.data import LineCrops, Vocabulary, WidthBatches, collate, read_lines
from training.recognizer.model import ARCHS, build, greedy_decode

# Text regions whose errors are not primary-field errors: flavor text. (Reminder
# text is primary: a misread standard reminder reads as a card's own preText.)
# Lines that don't count toward images with primary reading errors, as in
# detector/data.py's SECONDARY: flavor text, and every footer part but the
# rarity character (the footer's small text is read but not scored).
FOOTER_SECONDARY = ('number', 'setLanguage', 'illustrator', 'designer', 'footnote', 'legal')


def is_secondary(region):
    key = region.split('.')[-1]
    if key.endswith('/flavor'):
        return True
    return key.startswith('Footer:') and key.rsplit('/', 1)[-1] in FOOTER_SECONDARY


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
            logits = model(images.to(device, non_blocking=True), widths).float()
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
            if not is_secondary(line['region']):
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


# Settings a resumed run must share with the checkpoint it continues.
RUN_SETTINGS = ('arch', 'lines', 'epochs', 'batch_size', 'lr', 'seed', 'stride', 'tokens', 'height', 'trainLines', 'jitter')


def save(checkpoint, path):
    """Writes a checkpoint whole or not at all, so a run stopped while saving
    can still resume from the previous one."""
    torch.save(checkpoint, path + '.part')
    os.replace(path + '.part', path)


def resume(args, config, model, optimizer, schedule, sampler, steps_per_epoch):
    """Restores a run from <out>/last.pt. A checkpoint with training state
    continues exactly, apart from the random crop jitter. One with weights
    only (saved before training state was) gets a fresh optimizer: the
    learning rate schedule and batch order are replayed exactly, and the
    rate is warmed up again over --resume-warmup steps while the optimizer
    relearns its gradient statistics.
    Returns the next epoch, the best score so far, the history and the resumes."""
    checkpoint = torch.load(os.path.join(args.out, 'last.pt'), map_location='cpu', weights_only=False)
    saved = {'arch': 'crnn', **checkpoint['config']}  # runs before --arch were all crnn
    changed = [name for name in RUN_SETTINGS if saved.get(name) != config.get(name)]
    if changed:
        raise SystemExit(f'cannot resume: {", ".join(changed)} differ from the checkpoint')
    model.load_state_dict(checkpoint['model'])
    epoch = checkpoint['epoch']
    state = checkpoint.get('training')
    if state:
        optimizer.load_state_dict(state['optimizer'])
        schedule.load_state_dict(state['schedule'])
        sampler.restore(epoch, state['sampler'])
        torch.set_rng_state(state['rng'])
        torch.cuda.set_rng_state(state['cudaRng'])
        resumes = state['resumes'] + [{'afterEpoch': epoch, 'exact': True}]
        return epoch + 1, tuple(state['best']), state['history'], resumes
    with open(os.path.join(args.out, 'history.json')) as file:
        saved = json.load(file)
    history = [record for record in saved['history'] if record['epoch'] <= epoch]
    best = min(((record['imagesWithPrimaryErrors'], record['edits']) for record in history),
               default=(math.inf, math.inf))
    with warnings.catch_warnings():
        # Stepping the schedule without optimizer steps is the point here.
        warnings.simplefilter('ignore')
        for _ in range(epoch * steps_per_epoch):
            schedule.step()
    for _ in range(epoch):
        sampler.batches()
    resumes = saved.get('resumes', []) + [{'afterEpoch': epoch, 'exact': False, 'warmupSteps': args.resume_warmup}]
    return epoch + 1, best, history, resumes


def base_key(key, base_arch, arch):
    """A base checkpoint's parameter name in the model being trained: the
    CRNN's encoder and collapse are the attention and conv readers'
    Encoder."""
    if base_arch == 'crnn' and arch != 'crnn' and key.split('.')[0] in ('encoder', 'collapse'):
        return f'encoder.{key}'
    return key


def warm_start(model, args, tokens):
    """Copies every weight of --base that fits the model. Output rows go by
    token, so tokens new to this vocabulary start fresh and dropped ones are
    left out. Returns what was copied, for the log."""
    base = torch.load(args.base, map_location='cpu', weights_only=False)
    base_arch, base_tokens = base['config'].get('arch', 'crnn'), base['config']['tokens']
    rows = [(new, base_tokens.index(token)) for new, token in enumerate(tokens) if token in base_tokens]
    state = model.state_dict()
    copied, skipped = 0, []
    for key, value in base['model'].items():
        target = base_key(key, base_arch, args.arch)
        if target not in state:
            skipped.append(key)
            continue
        if key.startswith('classify.') and value.shape[1:] == state[target].shape[1:]:
            merged = state[target].clone()
            for new, old in rows:
                merged[new] = value[old]
            state[target] = merged
            copied += 1
        elif state[target].shape == value.shape:
            state[target] = value
            copied += 1
        else:
            skipped.append(key)
    model.load_state_dict(state)
    print(f'warm start from {args.base}: {copied} tensors copied, {len(skipped)} skipped; '
          f'{len(rows)} of {len(tokens)} tokens known', flush=True)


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
    parser.add_argument('--max-width', type=int, default=1600, help='train lines wider than this (px) are left out')
    parser.add_argument('--arch', choices=ARCHS, default='crnn', help='the sequence layer (recognizer/model.py)')
    parser.add_argument('--resume', action='store_true', help='continue the run in --out from its last epoch')
    parser.add_argument('--base', help='a reader checkpoint to start from (warm_start)')
    parser.add_argument('--sample', type=int, help='train on this many random train lines (a pilot)')
    parser.add_argument('--val-sample', type=int, help='score on this many random val lines')
    parser.add_argument('--warmup', type=float, default=0.1, help='share of steps the learning rate rises')
    parser.add_argument('--resume-warmup', type=int, default=1000,
                        help='steps to warm the learning rate up over when resuming from weights only')
    args = parser.parse_args()
    torch.manual_seed(args.seed)
    os.makedirs(args.out, exist_ok=True)
    device = torch.device('cuda')

    train_lines = read_lines(os.path.join(args.lines, 'train'))
    vocabulary = Vocabulary.from_lines(train_lines)
    train = LineCrops(os.path.join(args.lines, 'train'), vocabulary, train_lines)
    keep = [i for i, (line, target) in enumerate(zip(train.lines, train.targets)) if feasible(line, target, args.stride)]
    dropped = len(train) - len(keep)
    # A batch is padded to its widest line: a few extreme lines (overlong
    # credits, near the crops' width cap) would need more GPU memory than
    # every other batch. Val is scored without gradients, so it keeps them.
    narrow = [i for i in keep if train.lines[i]['width'] <= args.max_width]
    too_wide = len(keep) - len(narrow)
    keep = narrow
    if args.sample and args.sample < len(keep):
        keep = sorted(random.Random(args.seed).sample(keep, args.sample))
    train = LineCrops(train.directory, vocabulary, [train_lines[i] for i in keep], jitter=train.framed)
    val_lines = read_lines(os.path.join(args.lines, 'val'))
    if args.val_sample and args.val_sample < len(val_lines):
        val_lines = random.Random(args.seed).sample(val_lines, args.val_sample)
    val = LineCrops(os.path.join(args.lines, 'val'), vocabulary, val_lines)
    print(f'{len(train)} train lines ({dropped} too narrow for CTC, {too_wide} wider than {args.max_width} px dropped), '
          f'{len(val)} val lines, '
          f'{len(vocabulary.tokens)} tokens', flush=True)

    model = build({'arch': args.arch, 'height': train.height, 'stride': args.stride},
                  len(vocabulary.tokens)).to(device)
    print(f'{sum(p.numel() for p in model.parameters()) / 1e6:.1f}M parameters', flush=True)
    if args.base and not args.resume:
        warm_start(model, args, vocabulary.tokens)
    sampler = WidthBatches([line['width'] for line in train.lines], args.batch_size, True, args.seed)
    loader = DataLoader(train, batch_sampler=sampler, collate_fn=collate, num_workers=args.workers,
                        pin_memory=True, persistent_workers=True)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, args.lr, total_steps=args.epochs * len(loader),
                                                   pct_start=args.warmup)
    ctc = nn.CTCLoss(blank=0, zero_infinity=True)
    config = {**vars(args), 'tokens': vocabulary.tokens, 'height': train.height, 'trainLines': len(train),
              'droppedLines': dropped, 'tooWideLines': too_wide, 'jitter': train.jitter}
    history = []
    # The checkpoint kept is the one with the fewest val images with primary
    # reading errors (then fewest edits); total edits alone let a few
    # unreadable lines decide.
    best = (math.inf, math.inf)
    first, resumes, warmup = 1, [], 0
    if args.resume:
        first, best, history, resumes = resume(args, config, model, optimizer, schedule, sampler, len(loader))
        warmup = resumes[-1].get('warmupSteps', 0)
        print(f'resuming at epoch {first} ({"exactly" if resumes[-1]["exact"] else f"warming up over {warmup} steps"})',
              flush=True)
    for epoch in range(first, args.epochs + 1):
        start = time.time()
        total = 0.0
        for step, (images, widths, targets, lengths, _) in enumerate(loader, 1):
            if epoch == first and step <= warmup:
                for group, rate in zip(optimizer.param_groups, schedule.get_last_lr()):
                    group['lr'] = rate * step / warmup
            images = images.to(device, non_blocking=True)
            with torch.autocast('cuda', dtype=torch.bfloat16):
                logits = model(images, widths)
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
        with open(os.path.join(args.out, f'val-errors-{epoch:02d}.jsonl'), 'w') as file:
            for error in metrics['errors']:
                file.write(json.dumps(error, ensure_ascii=False) + '\n')
        score = (metrics['imagesWithPrimaryErrors'], metrics['edits'])
        if score < best:
            best = score
            save(checkpoint, os.path.join(args.out, 'best.pt'))
        with open(os.path.join(args.out, 'history.json'), 'w') as file:
            json.dump({'config': config, 'history': history, 'resumes': resumes}, file, indent=2, ensure_ascii=False)
        # Saved last: a run stopped before this resumes from the previous epoch.
        save({**checkpoint, 'training': {
            'optimizer': optimizer.state_dict(), 'schedule': schedule.state_dict(),
            'sampler': sampler.state(epoch), 'rng': torch.get_rng_state(), 'cudaRng': torch.cuda.get_rng_state(),
            'best': list(best), 'history': history, 'resumes': resumes
        }}, os.path.join(args.out, 'last.pt'))


if __name__ == '__main__':
    main()
