"""Exports the reading models to ONNX, for running without Python (ONNX
Runtime in an app), and checks each export against PyTorch.

    .venv/bin/python export/to_onnx.py --out data/onnx/v3
    .venv/bin/python export/to_onnx.py --out data/onnx/v3-int8 --weights int8

Writes detector.onnx, reader.onnx and visual-<task>.onnx (thumb, rarity,
indicator, face, and watermark when the visual model has it), plus
config.json with what code around the models needs: the detector's regions
and scale, the reader's alphabet and stride, and the visual model's windows
and labels. Also the data the pipeline keeps beside the models, in forms any
language reads:
- masks.json: where each template puts text (detector/masks.py), one string
  of 0s and 1s per row of 8 px cells on the 750 px card;
- art.json and art/<n>.png: where the art shows through each template's
  frame (layout/art_visibility.py), as grayscale PNGs the size of the art box
  at 750 px wide.
docs/inference.md describes running them. Inputs:

- detector: float32 N x 3 x H x W, RGB in [-0.5, 0.5], the card scaled to
  750 px wide and padded to a multiple of 32 (detector/data.py load_image);
  output N x (3 + regions) x H/2 x W/2 (detector/model.py split_outputs).
- reader: float32 N x 3 x 48 x W, line crops (recognizer/crops.py) in
  [-0.5, 0.5], padded on the right with zeros; output N x W/stride x tokens,
  decoded greedily (recognizer/model.py greedy_decode). An attention reader
  (config reader.arch "attn") also takes "widths", int64 N, each crop's
  width before padding (config reader.inputs lists the inputs).
- visual-*: uint8 N x 3 x H x W, RGB (visual/extract.py); output logits.

With --weights int8, weights are stored as 8-bit integers with one scale
per output (a convolution's output channel, a linear or LSTM weight row)
and dequantized when the model loads, about a quarter of the size;
computation stays in float32.
"""
import argparse
import importlib.util
import json
import os
import sys

import numpy as np
import onnx
import torch
from onnx import helper, numpy_helper
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
sys.path.insert(0, os.path.join(ROOT, 'visual'))
from extract import (COLORS, FACES, FRAME_COLORS, FRAMES, LAYOUTS, MARGIN, RARITIES, RENDERERS, THUMB,  # noqa: E402
                     WATERMARKS, WINDOWS)  # noqa: E402
from nets import load_nets  # noqa: E402


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


detector_model = load_module('detector_model', 'detector/model.py')
recognizer_model = load_module('recognizer_model', 'recognizer/model.py')


def load_models(detector, recognizer, visual):
    """The PyTorch models, on the CPU in float32, and their settings."""
    det = detector_model.load(detector, 'cpu').to(memory_format=torch.contiguous_format)
    det_config = torch.load(detector, map_location='cpu', weights_only=False)['config']
    checkpoint = torch.load(recognizer, map_location='cpu', weights_only=False)
    config = checkpoint['config']
    reader = recognizer_model.build(config)
    reader.load_state_dict(checkpoint['model'])
    reader.eval()
    nets = load_nets(os.path.join(visual, 'model.pt'))
    settings = {
        'detector': {'regions': det.regions, 'width': 750, 'multiple': 32, 'stride': 2,
                     'channels': det_config.get('width')},
        'reader': {'arch': config.get('arch', 'crnn'), 'tokens': config['tokens'], 'height': config['height'],
                   'stride': config['stride'], 'blank': 0,
                   'inputs': ['lines', 'widths'] if config.get('arch') == 'attn' else ['lines']},
        'visual': {'renderers': RENDERERS, 'layouts': LAYOUTS, 'rarities': RARITIES, 'colors': COLORS,
                   'faces': FACES, 'watermarks': WATERMARKS, 'frames': FRAMES, 'frameColors': FRAME_COLORS,
                   'windows': WINDOWS, 'margin': MARGIN,
                   'thumb': {'width': THUMB[0], 'height': THUMB[1]},
                   'outputs': {task: net.head.out_features for task, net in nets.items()}},
    }
    return det, reader, nets, settings


def export(model, example, path, input_name, output_name, dynamic):
    """Exports with the dynamic axes given ({axis: name}), and returns the
    path. A model with several inputs takes a tuple of examples, a list of
    names and {name: axes}."""
    examples = example if isinstance(example, tuple) else (example,)
    names = input_name if isinstance(input_name, list) else [input_name]
    axes = dynamic if isinstance(input_name, list) else {input_name: dynamic}
    torch.onnx.export(model, examples, path, input_names=names, output_names=[output_name],
                      dynamic_axes={**axes, output_name: {0: 'batch'}}, opset_version=17, dynamo=False)
    onnx.checker.check_model(path)
    return path


# Weights worth storing in 8 bits: convolution, linear and LSTM matrices.
QUANTIZED_OPS = {'Conv': [1], 'Gemm': [1], 'MatMul': [1], 'LSTM': [1, 2]}


def output_axis(node, index):
    """The axis of a weight that runs over the node's outputs: a Conv's or a
    transposed Gemm's first, a MatMul's last, and an LSTM's gate rows (its
    weights are directions x 4 hidden x inputs)."""
    if node.op_type == 'LSTM':
        return 1
    if node.op_type == 'MatMul':
        return -1
    if node.op_type == 'Gemm':
        trans_b = next((attribute.i for attribute in node.attribute if attribute.name == 'transB'), 0)
        return 0 if trans_b else 1
    return 0


def int8_weights(path, out):
    """Stores the large float weights of a model as int8 with a float scale
    per output (output_axis), dequantized by DequantizeLinear nodes."""
    model = onnx.load(path)
    graph = model.graph
    initializers = {init.name: init for init in graph.initializer}
    axes = {}
    for node in graph.node:
        for index in QUANTIZED_OPS.get(node.op_type, []):
            if index < len(node.input) and node.input[index] in initializers:
                axes.setdefault(node.input[index], set()).add(output_axis(node, index))
    added = []
    for name, found in axes.items():
        weights = numpy_helper.to_array(initializers[name]).astype(np.float32)
        if weights.size < 1024 or len(found) > 1:
            continue
        axis = found.pop() % weights.ndim
        moved = np.moveaxis(weights, axis, 0)
        scale = np.abs(moved.reshape(moved.shape[0], -1)).max(axis=1) / 127
        scale[scale == 0] = 1
        shape = [1] * weights.ndim
        shape[axis] = -1
        quantized = np.clip(np.round(weights / scale.reshape(shape)), -127, 127).astype(np.int8)
        graph.initializer.remove(initializers[name])
        graph.initializer.extend([numpy_helper.from_array(quantized, f'{name}_q'),
                                  numpy_helper.from_array(scale.astype(np.float32), f'{name}_scale'),
                                  numpy_helper.from_array(np.zeros(len(scale), np.int8), f'{name}_zero')])
        added.append(helper.make_node('DequantizeLinear', [f'{name}_q', f'{name}_scale', f'{name}_zero'], [name],
                                      axis=axis, name=f'{name}_dequantize'))
    for node in reversed(added):
        graph.node.insert(0, node)
    onnx.checker.check_model(model)
    onnx.save(model, out)
    return out


def write_masks(path, out):
    """masks.json from a masks.npz (detector/masks.py)."""
    sys.path.insert(0, os.path.join(ROOT, 'detector'))
    import masks as text_masks
    templates = text_masks.load(path)
    rows, cols = next(iter(templates.values())).shape
    data = {'cell': text_masks.CELL, 'inside': text_masks.INSIDE, 'rows': rows, 'cols': cols,
            'templates': {name: [''.join('1' if cell else '0' for cell in row) for row in mask]
                          for name, mask in sorted(templates.items())}}
    with open(os.path.join(out, 'masks.json'), 'w') as file:
        json.dump(data, file, indent=1)


def write_art(path, out):
    """art.json and art/<n>.png from an art visibility file (layout/art_visibility.py)."""
    art = load_module('layout_art', 'layout/art.py')
    os.makedirs(os.path.join(out, 'art'), exist_ok=True)
    maps = []
    for template, found in sorted(art.load_visibility(path).items()):
        for slot, box, shown in found:
            name = f'art/{len(maps)}.png'
            Image.fromarray(shown, 'L').save(os.path.join(out, name), optimize=True)
            maps.append({'template': template, 'slot': slot, 'box': box, 'file': name})
    with open(os.path.join(out, 'art.json'), 'w') as file:
        json.dump({'shown': art.SHOWN, 'maps': maps}, file, indent=1)


def parity(session_path, model, example):
    """Largest difference between ONNX Runtime and PyTorch on an example."""
    import onnxruntime
    session = onnxruntime.InferenceSession(session_path, providers=['CPUExecutionProvider'])
    examples = example if isinstance(example, tuple) else (example,)
    got = session.run(None, {spec.name: value.numpy() for spec, value in zip(session.get_inputs(), examples)})[0]
    with torch.no_grad():
        want = model(*examples).numpy()
    return float(np.abs(got - want).max()), float(np.abs(want).max())


def examples(dataset, visual_data):
    """Real inputs for each model: a card, line crops and visual windows."""
    sys.path.insert(0, os.path.join(ROOT, 'detector'))
    from data import load_image
    with open(os.path.join(dataset, 'index', 'val.jsonl')) as file:
        rows = [json.loads(line) for line, _ in zip(file, range(2))]
    cards = [load_image(os.path.join(dataset, row['image'])) for row in rows]
    height = max(card.shape[1] for card, _, _ in cards)
    batch = torch.zeros(len(cards), 3, height, cards[0][0].shape[2])
    for i, (card, _, _) in enumerate(cards):
        batch[i, :, :card.shape[1]] = card
    crops = torch.rand(3, 3, 48, 320) - 0.5
    windows = {}
    for task in ('thumb', *WINDOWS):
        if not os.path.exists(os.path.join(visual_data, f'val-{task}.npy')):
            continue
        array = np.load(os.path.join(visual_data, f'val-{task}.npy'), mmap_mode='r')[:4]
        if task != 'thumb':
            my, mx = MARGIN['y'], MARGIN['x']
            array = array[:, my:array.shape[1] - my, mx:array.shape[2] - mx]
        windows[task] = torch.from_numpy(np.ascontiguousarray(array)).permute(0, 3, 1, 2).contiguous()
    return batch, crops, windows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--detector', default=os.path.join(ROOT, 'data/detector/det-5/best.pt'))
    parser.add_argument('--recognizer', default=os.path.join(ROOT, 'data/recognizer/conv-6/best.pt'))
    parser.add_argument('--visual', default=os.path.join(ROOT, 'data/visual/vis-5'))
    parser.add_argument('--masks', default=os.path.join(ROOT, 'data/detector/det-5/masks.npz'))
    parser.add_argument('--art-visibility', default=os.path.join(ROOT, 'data/layout/art-visibility.npz'))
    parser.add_argument('--dataset', default=os.path.join(ROOT, 'data/datasets/mixed-v3r'),
                        help='cards to check the exports on')
    parser.add_argument('--visual-data', default=os.path.join(ROOT, 'data/visual/mixed-v3r'))
    parser.add_argument('--weights', choices=['float32', 'int8'], default='float32')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    det, reader, nets, settings = load_models(args.detector, args.recognizer, args.visual)
    card, crops, windows = examples(args.dataset, args.visual_data)
    exported = {
        'detector': (det, card, export(det, card, os.path.join(args.out, 'detector.onnx'), 'images', 'maps',
                                       {0: 'batch', 2: 'height', 3: 'width'})),
    }
    if settings['reader']['inputs'] == ['lines', 'widths']:
        widths = torch.tensor([crops.shape[3], crops.shape[3] * 2 // 3, crops.shape[3] // 3])
        exported['reader'] = (reader, (crops, widths), export(
            reader, (crops, widths), os.path.join(args.out, 'reader.onnx'), ['lines', 'widths'], 'logits',
            {'lines': {0: 'batch', 3: 'width'}, 'widths': {0: 'batch'}}))
    else:
        exported['reader'] = (reader, crops, export(reader, crops, os.path.join(args.out, 'reader.onnx'), 'lines',
                                                    'logits', {0: 'batch', 3: 'width'}))
    for task, net in nets.items():
        path = os.path.join(args.out, f'visual-{task}.onnx')
        exported[f'visual-{task}'] = (net, windows[task], export(net, windows[task], path, 'images', 'logits',
                                                                 {0: 'batch'}))
    report = {}
    for name, (model, example, path) in exported.items():
        if args.weights == 'int8':
            path = int8_weights(path, path)
        difference, scale = parity(path, model, example)
        report[name] = {'bytes': os.path.getsize(path), 'maxDifference': difference, 'maxOutput': scale}
        print(f'{name:18} {os.path.getsize(path) / 1e6:6.2f} MB, largest difference from PyTorch '
              f'{difference:.2e} (outputs up to {scale:.1f})', flush=True)
    settings['weights'] = args.weights
    write_masks(args.masks, args.out)
    write_art(args.art_visibility, args.out)
    with open(os.path.join(args.out, 'config.json'), 'w') as file:
        json.dump(settings, file, indent=2, ensure_ascii=False)
    with open(os.path.join(args.out, 'export.json'), 'w') as file:
        json.dump(report, file, indent=2)
    print(f"total {sum(r['bytes'] for r in report.values()) / 1e6:.1f} MB", flush=True)


if __name__ == '__main__':
    main()
