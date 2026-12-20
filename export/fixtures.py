"""Reference results for ports of the reading pipeline (an app running the
exported ONNX models without Python, docs/inference.md): what each step
gives for a few card images, from pipeline/read.py running the same models.

    .venv/bin/python export/fixtures.py --onnx data/onnx/v1-int8 --out data/onnx/v1-int8/fixtures \
        data/samples/import-test/*

Cards are read one at a time (pipeline/read.py --batch 1), so the reader's
batches are one card's lines. For each image, <out>/<n>/ holds:

- source.<ext>: the image as given.
- card.png: the card scaled to 750 px wide, as the detector and the visual
  model see it.
- visual-<network>.png: each visual network's input, margins removed.
- crops/<i>.png: the reader's crop of each kept line, 48 px high.
- art-<i>.png: each art slot's cut (transparent where the frame covers it).
- steps.json: every step's result: the scale, the lines found (750 px), the
  windows' anchors, each visual network's logits and reading, the layout
  facts from the found lines (lineFacts, which pick the text masks) and
  again from the read lines (textFacts, which give the card), the art boxes,
  the kept lines (the file's pixels) with their crop rectangles and text,
  and the card JSON pipeline/read.py prints.

<out>/index.json lists the images and their folders. The script checks that
its step-by-step result equals pipeline/read.py's for every card.
"""
import argparse
import importlib.util
import json
import os
import shutil
import sys

import numpy as np
import torch
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
_spec = importlib.util.spec_from_file_location('read', os.path.join(ROOT, 'pipeline/read.py'))
read = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(read)


def rounded(value):
    """Floats to 6 places, for a readable file."""
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, dict):
        return {key: rounded(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [rounded(item) for item in value]
    return value


def steps(pipeline, image, directory):
    """Runs one card through the pipeline step by step, saving each step's
    images in `directory`; returns steps.json's content."""
    card_image, scale = read.scaled_card(image)
    tensor, size, _ = read.card_tensor(image, (card_image, scale))
    found = read.detect(pipeline.detector, tensor[None].contiguous(), [size])[0]
    thumb, windows, anchors = read.card_inputs(card_image, found)
    inputs = read.VisualModel.inputs(thumb, windows)
    card_image.save(os.path.join(directory, 'card.png'))
    visual = {}
    for task, model in pipeline.visual.models.items():
        if task not in inputs:
            continue
        Image.fromarray(inputs[task]).save(os.path.join(directory, f'visual-{task}.png'))
        logits = model(torch.from_numpy(np.ascontiguousarray(inputs[task]))[None].permute(0, 3, 1, 2).contiguous())
        visual[task] = {'shape': list(inputs[task].shape), 'logits': logits[0].tolist()}
    seen = pipeline.visual.predict([inputs])[0]
    line_facts = read.facts(found)
    card = read.card_facts(line_facts, seen)
    card['rotated'] = card['layout'] in read.ROTATED or (card['layout'] == 'battle' and image.height > image.width)
    if card['rotated']:
        found_for_text, error = [], None
    elif not any(line['region'] in ('name', 'type') for line in found):
        found_for_text, error = [], read.NOT_A_CARD
    else:
        found_for_text, error = found, None
    kept = read.text_masks.keep(found_for_text, pipeline.masks.get(card['sourceTemplate']))
    crops = [read.recognizer_crops.cut(image, read.crop_line(read.rescale(line, 1 / scale))) for line in kept]
    os.makedirs(os.path.join(directory, 'crops'), exist_ok=True)
    for index, crop in enumerate(crops):
        Image.fromarray(crop).save(os.path.join(directory, 'crops', f'{index}.png'))
    texts = pipeline.reader.read(crops) if crops else []
    read_lines = [{**line, 'text': text} for line, text in zip(kept, texts)]
    text_facts = None
    if read_lines:  # the rules again, with the text
        text_facts = read.facts(read_lines)
        card = {**read.card_facts(text_facts, seen), 'rotated': card['rotated']}

    art = []
    for slot_index, (slot, box) in enumerate(read.art_boxes(card, found, clear=seen.get('clear', False))):
        entry = {'slot': slot, 'box750': box, 'box': [round(value / scale) for value in box]}
        shown = read.visibility_for(pipeline.art_maps, card['sourceTemplate'], slot_index, box)
        entry['visibilityMeasured'] = shown is not None
        read.cut(image, entry['box'], shown).save(os.path.join(directory, f'art-{slot_index}.png'))
        art.append(entry)

    lines = [read.rescale(line, 1 / scale) for line in read_lines]
    result = read.Pipeline.assemble({**card, 'art': [{'slot': a['slot'], 'box': a['box']} for a in art],
                                     **({'error': error} if error else {})}, lines)
    return {
        'fileSize': list(image.size), 'scale': scale, 'scaledSize': list(card_image.size),
        'paddedSize': [tensor.shape[2], tensor.shape[1]],
        'found': found, 'anchors': anchors,
        'visual': visual, 'seen': seen,
        'lineFacts': line_facts, 'textFacts': text_facts, 'card': card, 'error': error,
        'art': art,
        'kept': [{**line, 'crop': read.crop_line(line)['box'], 'cropWidth': crop.shape[1]}
                 for line, crop in zip(lines, crops)],
        'result': result,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('images', nargs='+')
    parser.add_argument('--onnx', required=True, help='an export/to_onnx.py folder')
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    pipeline = read.Pipeline(*(os.path.join(ROOT, read.DEFAULTS[name]) for name in
                               ('detector', 'masks', 'recognizer', 'visual')), torch.device('cpu'),
                             os.path.join(ROOT, read.DEFAULTS['art_visibility']))
    pipeline.use_onnx(args.onnx)
    os.makedirs(args.out, exist_ok=True)
    index = []
    for number, path in enumerate(args.images):
        directory = os.path.join(args.out, f'{number:02d}')
        shutil.rmtree(directory, ignore_errors=True)
        os.makedirs(directory)
        source = f'source{os.path.splitext(path)[1].lower()}'
        shutil.copyfile(path, os.path.join(directory, source))
        with Image.open(path) as image:
            image = image.convert('RGB')
        found = steps(pipeline, image, directory)
        whole = pipeline.read([image])[0]
        if found['result'] != whole:
            raise SystemExit(f'{path}: the steps disagree with pipeline/read.py\n{found["result"]}\n{whole}')
        with open(os.path.join(directory, 'steps.json'), 'w') as file:
            json.dump(rounded(found), file, indent=1, ensure_ascii=False)
        index.append({'image': os.path.abspath(path), 'folder': f'{number:02d}', 'source': source})
        name = (found['result'].get('fields') or {}).get('name') or found['result'].get('error') or found['result'].get('layout')
        print(f'{number:02d} {os.path.basename(path)}: {name}', flush=True)
    with open(os.path.join(args.out, 'index.json'), 'w') as file:
        json.dump({'onnx': os.path.abspath(args.onnx), 'cards': index}, file, indent=1, ensure_ascii=False)


if __name__ == '__main__':
    main()
