"""Times the reading pipeline on a dataset split and records the result, with
the machine it ran on, in docs/benchmarks/benchmarks.json.

    .venv/bin/python -m training.benchmarks.pipeline --dataset data/datasets/mixed-v3r --split val
    .venv/bin/python -m training.benchmarks.pipeline --dataset data/datasets/mixed-v3r --split val \
        --onnx dist/models/mtgrr-v3.2-int8

The first batch warms the models up and is timed apart. Times include
decoding the images, as pipeline/read.py reports them. Runs from the same
commit, machine, backend and models replace each other unless --keep.
"""
import argparse
import datetime
import json
import os
import subprocess
import time

import torch
from PIL import Image

from training.benchmarks.machine import hardware, machine_id, software
from training.defaults import MODELS, ROOT
from training.pipeline.read import Pipeline, batches

RESULTS = os.path.join(ROOT, 'docs/benchmarks/benchmarks.json')


def commit():
    head = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=ROOT, capture_output=True, text=True)
    dirty = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no', '--', '.',
                            ':!docs/benchmarks/benchmarks.json'], cwd=ROOT, capture_output=True, text=True)
    return head.stdout.strip() + ('-dirty' if dirty.stdout.strip() else '')


def relative(path):
    path = os.path.abspath(path)
    return os.path.relpath(path, ROOT) if path.startswith(ROOT + os.sep) else path


def backend(args):
    if args.onnx:
        return 'onnx-cpu'
    return f'torch-{args.device}'


def load_images(dataset, split, count):
    with open(os.path.join(dataset, 'index', f'{split}.jsonl')) as file:
        paths = [json.loads(line)['image'] for line in file if line.strip()][:count]
    return [os.path.join(dataset, path) for path in paths]


def timed_read(pipeline, paths, batch):
    seconds = 0.0
    for chunk in batches(paths, batch):
        began = time.perf_counter()
        images = []
        for path in chunk:
            with Image.open(path) as image:
                images.append(image.convert('RGB'))
        pipeline.read(images)
        seconds += time.perf_counter() - began
    return seconds


def run(args):
    device = torch.device('cpu' if args.onnx else args.device)
    began = time.perf_counter()
    pipeline = Pipeline(args.detector, args.masks, args.recognizer, args.visual, device, args.art_visibility)
    if args.onnx:
        pipeline.use_onnx(args.onnx)
    load_seconds = time.perf_counter() - began
    paths = load_images(args.dataset, args.split, args.batch + args.cards)
    warmup, measured = paths[:args.batch], paths[args.batch:]
    if device.type == 'cuda':
        torch.cuda.reset_peak_memory_stats()
    warmup_seconds = timed_read(pipeline, warmup, args.batch)
    seconds = timed_read(pipeline, measured, args.batch)
    metrics = {
        'msPerCard': round(1000 * seconds / max(len(measured), 1), 1),
        'cardsPerSecond': round(len(measured) / seconds, 2) if seconds else None,
        'loadSeconds': round(load_seconds, 2),
        'warmupSeconds': round(warmup_seconds, 2),
    }
    if device.type == 'cuda':
        metrics['peakGpuMemoryMB'] = round(torch.cuda.max_memory_allocated() / 1024 ** 2)
    return len(measured), metrics


def record(result, machine, path):
    if os.path.exists(path):
        with open(path) as file:
            data = json.load(file)
    else:
        data = {'machines': {}, 'results': []}
    data['machines'][result['machine']] = machine
    same = ('commit', 'machine', 'benchmark', 'backend', 'models', 'dataset')
    if not result.pop('keep'):
        data['results'] = [old for old in data['results'] if any(old.get(key) != result[key] for key in same)]
    data['results'].append(result)
    data['results'].sort(key=lambda entry: (entry['date'], entry['machine'], entry['backend']))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as file:
        json.dump(data, file, indent=2, ensure_ascii=False)
        file.write('\n')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', default='val')
    parser.add_argument('--cards', type=int, default=300, help='cards to time, after a warm-up batch')
    parser.add_argument('--batch', type=int, default=8)
    parser.add_argument('--device', choices=['cuda', 'cpu'], default='cuda' if torch.cuda.is_available() else 'cpu')
    parser.add_argument('--onnx', help='run the ONNX models exported to this folder, on the CPU')
    parser.add_argument('--machine', help='name the machine (default: from its CPU and GPU)')
    parser.add_argument('--note', help='what is special about this run')
    parser.add_argument('--keep', action='store_true', help='keep earlier runs of the same setup')
    parser.add_argument('--out', default=RESULTS)
    parser.add_argument('--dry-run', action='store_true', help='print the result without recording it')
    for name, path in MODELS.items():
        parser.add_argument(f'--{name}', default=path)
    args = parser.parse_args()

    machine = hardware()
    cards, metrics = run(args)
    models = {name: relative(getattr(args, name)) for name in MODELS}
    if args.onnx:
        models = {'onnx': relative(args.onnx)}
    result = {
        'date': datetime.date.today().isoformat(),
        'commit': commit(),
        'machine': args.machine or machine_id(machine),
        'benchmark': 'pipeline',
        'backend': backend(args),
        'models': models,
        'dataset': f'{os.path.basename(os.path.normpath(args.dataset))}/{args.split}',
        'cards': cards,
        'batch': args.batch,
        'metrics': metrics,
        'software': software(),
        **({'note': args.note} if args.note else {}),
        'keep': args.keep,
    }
    print(json.dumps({key: value for key, value in result.items() if key != 'keep'}, indent=2))
    if not args.dry_run:
        record(result, machine, args.out)
        print(f'recorded in {relative(args.out)}')


if __name__ == '__main__':
    main()
