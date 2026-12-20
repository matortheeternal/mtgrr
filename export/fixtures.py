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
- visual-<network>.png: each visual network's input, margins removed;
  sideways-<network>.png, a sideways card's windows cut turned upright;
  half-rarity.png, a split or room card's top half's rarity window.
- crops/<i>.png: the reader's crop of each kept line, 48 px high, view by
  view.
- art-<i>.png: each art slot's cut (transparent where the frame covers it).
- steps.json: every step's result: the scale, the lines found (750 px), the
  windows' anchors, each visual network's logits and reading, a sideways
  card's views tried and its windows' logits, a split or room card's half
  rarity window's logits and reading (half), the layout facts from the
  found lines (lineFacts, which pick the text masks and views) and again
  from the read lines (textFacts, which give the card), the art boxes, each
  view read (turns, its lines found and the kept lines in the file's pixels
  so turned, with their crop rectangles and text), and the card JSON
  pipeline/read.py prints.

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


def network_inputs(pipeline, inputs, directory, prefix='visual'):
    """Each visual network's input saved as <prefix>-<network>.png, and its logits."""
    visual = {}
    for task, model in pipeline.visual.models.items():
        if task not in inputs:
            continue
        Image.fromarray(inputs[task]).save(os.path.join(directory, f'{prefix}-{task}.png'))
        logits = model(torch.from_numpy(np.ascontiguousarray(inputs[task]))[None].permute(0, 3, 1, 2).contiguous())
        visual[task] = {'shape': list(inputs[task].shape), 'logits': logits[0].tolist()}
    return visual


def steps(pipeline, image, directory):
    """Runs one card through the pipeline step by step, saving each step's
    images in `directory`; returns steps.json's content."""
    card_image, scale = read.scaled_card(image)
    tensor, size, _ = read.card_tensor(image, (card_image, scale))
    found = read.detect(pipeline.detector, tensor[None].contiguous(), [size])[0]
    thumb, windows, anchors = read.card_inputs(card_image, found)
    inputs = read.VisualModel.inputs(thumb, windows)
    card_image.save(os.path.join(directory, 'card.png'))
    visual = network_inputs(pipeline, inputs, directory)
    seen = pipeline.visual.predict([inputs])[0]
    line_facts = read.facts(found)
    card = read.card_facts(line_facts, seen)
    found_as_given = found

    sideways, turn = None, 0
    if card['layout'] not in read.TEXT_TURNS and not read.has_name_or_type(found):
        tried = [{'turn': k, 'found': pipeline.detect([read.turned(card_image, k)])[0]} for k in read.SIDEWAYS]
        for entry in tried:
            entry['cardText'] = read.card_text(entry['found'])
        best = max(tried, key=lambda entry: entry['cardText'])
        sideways = {'tried': tried, 'turn': None}
        if best['cardText']:
            turn, found = best['turn'], best['found']
            side_inputs = read.sideways_inputs(card_image, turn, found)
            sideways.update(turn=turn, visual=network_inputs(pipeline, side_inputs, directory, 'sideways'))
            seen = {**{fact: value for fact, value in seen.items() if fact not in read.WINDOW_FACTS},
                    **pipeline.visual.predict([side_inputs])[0]}
            line_facts = read.facts(found)
            card = read.card_facts(line_facts, seen)
    card.update(turn=turn, **read.text_views(card, image, turn))
    error = None
    if turn:
        card['meldStyle'] = 'top' if any(line['region'] == 'name' for line in found) else 'bottom'
    elif card['textTurns'] == (0,) and not read.has_name_or_type(found):
        error = card['error'] = read.NOT_A_CARD

    upright, upright_card = read.turned(image, turn), read.turned(card_image, turn)
    entry = {'card': card, 'found': {0: found}, 'scaled': upright_card}
    for k in card['views'][1:]:
        entry['found'][k] = pipeline.detect([read.turned(upright_card, k)])[0]
    half = None
    half_inputs = read.half_inputs(entry) if card['layout'] in read.HALVES else None
    if half_inputs is not None:
        half = network_inputs(pipeline, half_inputs, directory, 'half')
        half_seen = pipeline.visual.predict([half_inputs])[0]
        card.update(rarity=half_seen['rarity'], rarityConfidence=half_seen['rarityConfidence'])
        half['rarity'].update(rarity=half_seen['rarity'], rarityConfidence=half_seen['rarityConfidence'])
    kept = read.view_lines(entry, pipeline.masks)
    views = []
    os.makedirs(os.path.join(directory, 'crops'), exist_ok=True)
    count = 0
    for k, view_kept in kept.items():
        view = read.turned(upright, k)
        crops = [read.recognizer_crops.cut(view, read.crop_line(read.rescale(line, 1 / scale))) for line in view_kept]
        texts = pipeline.reader.read(crops) if crops else []
        lines = []
        for line, crop, text in zip(view_kept, crops, texts):
            Image.fromarray(crop).save(os.path.join(directory, 'crops', f'{count}.png'))
            count += 1
            file_line = read.rescale(line, 1 / scale)
            lines.append({**file_line, 'text': text, 'crop': read.crop_line(file_line)['box'], 'cropWidth': crop.shape[1]})
        views.append({'turn': k, 'found': entry['found'][k], 'kept': lines})
    read_lines = {view['turn']: [{key: value for key, value in line.items() if key not in ('crop', 'cropWidth')}
                                 for line in view['kept']] for view in views}
    text_facts = None
    if card['layout'] not in read.TEXT_TURNS and read_lines.get(0):  # the rules again, with the text
        text_facts = read.facts([read.rescale(line, scale) for line in read_lines[0]])
        card = {**card, **read.card_facts(text_facts, seen)}

    art = []
    boxes = () if turn else read.art_boxes(card, found, clear=seen.get('clear', False))
    for slot_index, (slot, box) in enumerate(boxes):
        art_entry = {'slot': slot, 'box750': box, 'box': [round(value / scale) for value in box]}
        shown = read.visibility_for(pipeline.art_maps, card['sourceTemplate'], slot_index, box)
        art_entry['visibilityMeasured'] = shown is not None
        read.cut(image, art_entry['box'], shown).save(os.path.join(directory, f'art-{slot_index}.png'))
        art.append(art_entry)

    card['art'] = [{'slot': a['slot'], 'box': a['box']} for a in art]
    result = read.Pipeline.assemble(card, read_lines)
    return {
        'fileSize': list(image.size), 'scale': scale, 'scaledSize': list(card_image.size),
        'paddedSize': [tensor.shape[2], tensor.shape[1]],
        'found': found_as_given,
        'anchors': anchors, 'visual': visual, 'sideways': sideways, 'half': half, 'seen': seen,
        'lineFacts': line_facts, 'textFacts': text_facts, 'card': card, 'error': error,
        'art': art, 'views': views, 'result': result,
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
