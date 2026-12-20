"""Reads card images into card JSON: the whole pipeline, with nothing taken
from an answer key.

    .venv/bin/python pipeline/read.py card.png other.jpg --out cards.jsonl
    .venv/bin/python pipeline/read.py --dataset data/datasets/cm-m15-v3 --split val --out data/pipeline/v1-cm-v3-val

The first form reads the images given. The second reads a dataset split and
scores the result against its answer keys (eval/cli.js).

Per card:
1. The line detector finds the text lines and their regions.
2. The visual model looks at the whole card (renderer; split, aftermath and
   room cards, whose text is rotated; the clear frame), at the symbols beside
   the lines (rarity, color indicator, face symbol) and at the text box
   (watermark, in Card Magician's names, such as "ravnica/wu").
3. The layout rules read the card's template family from where its lines
   sit (layout/rules.py), and the two together give layout and template.
4. Lines outside where that template puts text are dropped (text masks),
   and the rest are read. The layout rules then look again, with the text:
   a land's type line, a leveler's labels. That gives the card's final
   layout and template, its art and its assembly.
5. Assembly turns the read lines into fields (assembly/assemble.py). The
   rarity is the footer's printed letter, or else the set symbol's
   ("rarityFrom": footer, number or symbol; "rarityUncertain": true when the
   visual model is less than 90% sure of the symbol).
6. The art's place follows from the template (layout/art.py): "art" lists
   each art slot's box, [left, top, width, height] in the image's pixels.
   With --art DIR, each is also cut out and saved as a PNG named after the
   image (" - Top" and " - Bottom" for split halves), and its entry gets a
   "file". A cut is the whole box, with what the frame covers left
   transparent (--art-fill black to fill it instead).

With --onnx, the models exported by export/to_onnx.py run in ONNX Runtime
on the CPU instead of PyTorch, as an app without Python would run them.

Rotated cards (split, aftermath and room cards, and battles exported
portrait) are recognized but not yet read: they get their layout,
template and renderer, no fields, and "unread": "rotated text". A file that
isn't a readable image, or shows no card (no name or type line found: a card
back, a blank), gets a line {"image", "error"}. Each output line has
the image path as given; --progress writes {"done", "total"} lines to stderr
after each batch.
"""
import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time

import numpy as np
import torch
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
# Detector modules first: layout/ and assembly/ also have an evaluate.py.
for directory in ('assembly', 'layout', 'visual', 'detector'):
    sys.path.insert(0, os.path.join(ROOT, directory))
from data import card_tensor, rescale, scaled_card  # noqa: E402
from detect import crop_line, detect  # noqa: E402
import masks as text_masks  # noqa: E402
from model import load as load_detector  # noqa: E402
from evaluate import Reader, recognizer_crops  # noqa: E402
from extract import card_inputs  # noqa: E402
from predict import VisualModel  # noqa: E402
from rules import card_facts, facts, framed_template  # noqa: E402
from art import art_boxes, cut, load_visibility, visibility_for  # noqa: E402

# assembly/assemble.py by path: its directory's evaluate.py is not the detector's.
_spec = importlib.util.spec_from_file_location('assemble', os.path.join(ROOT, 'assembly/assemble.py'))
assembly = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(assembly)

DEFAULTS = {
    'detector': 'data/detector/det-5/best.pt',
    'masks': 'data/detector/det-5/masks.npz',
    'recognizer': 'data/recognizer/conv-6/best.pt',
    'visual': 'data/visual/vis-4',
    'art_visibility': 'data/layout/art-visibility.npz',
}
NOT_A_CARD = 'not a card: no name or type line found'
ROTATED = ('split', 'aftermath', 'room')
FIELDS = ['name', 'manaCost', 'typeLine', 'rulesText', 'preText', 'postText', 'flavorText', 'power', 'toughness',
          'loyalty', 'colorIndicator', 'rarity', 'watermark']


class OnnxNet:
    """An exported model in ONNX Runtime, called like its PyTorch original."""

    def __init__(self, path, regions=None, stride=None):
        import onnxruntime
        self.session = onnxruntime.InferenceSession(path, providers=['CPUExecutionProvider'])
        self.input = self.session.get_inputs()[0].name
        self.names = [spec.name for spec in self.session.get_inputs()]
        self.regions, self.stride = regions, stride

    def __call__(self, inputs, widths=None):
        feeds = {self.input: np.ascontiguousarray(inputs.detach().cpu().numpy())}
        if widths is not None and 'widths' in self.names:  # an attention reader
            feeds['widths'] = widths.cpu().numpy().astype(np.int64)
        return torch.from_numpy(self.session.run(None, feeds)[0]).to(inputs.device)

    def frames(self, widths):
        """The reader's output length for lines of these widths."""
        return torch.div(widths, self.stride, rounding_mode='floor')


class Pipeline:
    def __init__(self, detector, masks, recognizer, visual, device, art_visibility=None):
        self.device = device
        self.art_maps = load_visibility(art_visibility) if art_visibility and os.path.exists(art_visibility) else {}
        self.detector = load_detector(detector, device)
        self.masks = text_masks.load(masks)
        self.reader = Reader(recognizer, device)
        self.visual = VisualModel(visual, device)

    def use_onnx(self, directory):
        """Runs the exported models in `directory` instead of PyTorch's."""
        with open(os.path.join(directory, 'config.json')) as file:
            config = json.load(file)
        self.detector = OnnxNet(os.path.join(directory, 'detector.onnx'), regions=config['detector']['regions'])
        self.reader.model = OnnxNet(os.path.join(directory, 'reader.onnx'), stride=config['reader']['stride'])
        self.visual.models = {task: OnnxNet(os.path.join(directory, f'visual-{task}.onnx'))
                              for task in self.visual.models}

    def read(self, images, art_fill=False):
        """Card JSON for a batch of open RGB images. With art_fill (None for
        transparent, or an RGB color), each art entry also gets its cut
        ("image", a PIL image, layout/art.py cut())."""
        scaled = [scaled_card(image) for image in images]
        tensors = [card_tensor(image, done) for image, done in zip(images, scaled)]
        found_all = [None] * len(images)
        # One detector batch per tensor shape: landscape exports (MSE's
        # battles and split cards) are wider than they are tall.
        for shape in dict.fromkeys(tensor.shape for tensor, _, _ in tensors):
            group = [index for index, (tensor, _, _) in enumerate(tensors) if tensor.shape == shape]
            batch = torch.stack([tensors[index][0] for index in group]).to(self.device)
            found = detect(self.detector, batch.contiguous(memory_format=torch.channels_last),
                           [tensors[index][1] for index in group])
            for index, lines in zip(group, found):
                found_all[index] = lines
        seen_all = self.visual.predict([VisualModel.inputs(*card_inputs(card, found)[:2])
                                        for (card, _), found in zip(scaled, found_all)])
        cards, crops, owners = [], [], []
        for index, (image, (_, scale), found, seen) in enumerate(zip(images, scaled, found_all, seen_all)):
            card = card_facts(facts(found), seen)
            # Rotated text is not read yet: split, aftermath and room cards, and
            # battles exported portrait (Card Magician's; MSE's are landscape).
            card['rotated'] = card['layout'] in ROTATED or (card['layout'] == 'battle' and image.height > image.width)
            if card['rotated']:
                found = []
            elif not any(line['region'] in ('name', 'type') for line in found):
                card['error'], found = NOT_A_CARD, []
            kept = text_masks.keep(found, self.masks.get(card['sourceTemplate']))
            for line in kept:
                crops.append(recognizer_crops.cut(image, crop_line(rescale(line, 1 / scale))))  # the file's pixels
                owners.append((index, line))
            cards.append((card, []))
        for (index, line), text in zip(owners, self.reader.read(crops) if crops else []):
            cards[index][1].append({**line, 'text': text})
        results = []
        for (image, (_, scale), found, seen), (card, lines) in zip(zip(images, scaled, found_all, seen_all), cards):
            if lines:  # the rules again, with the text (layout/rules.py: lands, levelers)
                card = {**card_facts(facts(lines), seen), 'rotated': card['rotated']}
            card['art'] = []
            for slot_index, (slot, box) in enumerate(art_boxes(card, found, clear=seen.get('clear', False))):
                entry = {'slot': slot, 'box': [round(value / scale) for value in box]}
                if art_fill is not False:
                    shown = visibility_for(self.art_maps, card['sourceTemplate'], slot_index, box)
                    entry['image'] = cut(image, entry['box'], shown, art_fill)
                card['art'].append(entry)
            results.append((card, [rescale(line, 1 / scale) for line in lines]))
        return [self.assemble(card, lines) for card, lines in results]

    @staticmethod
    def assemble(card, lines):
        if card.get('error'):
            return {'error': card['error']}
        result = {'renderer': card['renderer'], 'layout': card['layout'],
                  'template': framed_template(card['template'], card.get('frame')),
                  'faceSymbol': card['faceSymbol'], 'art': card['art']}
        if card['rotated']:
            return {**result, 'fields': {field: None for field in FIELDS}, 'unread': 'rotated text'}
        assembled = assembly.assemble(lines, card['sourceTemplate'])
        rarity = assembly.rarity(lines, card['rarity'], card.get('rarityConfidence'), card['layout'],
                                 assembled['fields'].get('typeLine'))
        fields = {**assembled['fields'], 'colorIndicator': card['colorIndicator'], 'rarity': rarity['rarity'],
                  'watermark': card['watermark']}
        result['fields'] = {field: fields.get(field) for field in FIELDS}
        result['rarityFrom'] = rarity['from']
        if rarity['uncertain']:
            result['rarityUncertain'] = True
        if assembled.get('parts'):
            result['parts'] = assembled['parts']
        return result


ART_SUFFIXES = {'artImage': '', 'top.artImage': ' - Top', 'bottom.artImage': ' - Bottom'}


def save_art(path, card, directory):
    """Saves each art cut of a card (read(art_fill=...)) as a PNG in
    `directory`, named after the image, in place of its "image"."""
    stem = os.path.splitext(os.path.basename(path))[0]
    for entry in card.get('art', []):
        name = f"{stem}{ART_SUFFIXES.get(entry['slot'], ' - ' + entry['slot'])}.png"
        entry.pop('image').save(os.path.join(directory, name))
        entry['file'] = name


def batches(items, size):
    for start in range(0, len(items), size):
        yield items[start:start + size]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('images', nargs='*')
    parser.add_argument('--dataset', help='read and score a dataset split instead')
    parser.add_argument('--split', default='val')
    parser.add_argument('--out', required=True, help='JSON lines for images; a directory for a dataset')
    parser.add_argument('--batch', type=int, default=8)
    parser.add_argument('--failures', default='20')
    parser.add_argument('--progress', action='store_true', help='report progress on stderr')
    parser.add_argument('--art', help='also save each card\'s art, cut out, as PNGs in this folder')
    parser.add_argument('--art-fill', choices=['transparent', 'black'], default='transparent',
                        help='what goes where the frame covers the art')
    parser.add_argument('--onnx', help='run the ONNX models exported to this folder (export/to_onnx.py), on the CPU')
    for name, path in DEFAULTS.items():
        parser.add_argument(f'--{name}', default=os.path.join(ROOT, path))
    args = parser.parse_args()
    if bool(args.images) == bool(args.dataset):
        parser.error('give images or --dataset, not both')

    pipeline = Pipeline(args.detector, args.masks, args.recognizer, args.visual,
                        torch.device('cpu' if args.onnx else 'cuda'), args.art_visibility)
    art_fill = False if not args.art else (0, 0, 0) if args.art_fill == 'black' else None
    if args.onnx:
        pipeline.use_onnx(args.onnx)
    if args.dataset:
        with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
            paths = [json.loads(line)['image'] for line in file if line.strip()]
        os.makedirs(args.out, exist_ok=True)
        predictions = os.path.join(args.out, 'predictions.jsonl')
    else:
        paths, predictions = args.images, args.out
    if args.art:
        os.makedirs(args.art, exist_ok=True)

    seconds, done = 0.0, 0
    with open(predictions, 'w') as out:
        for chunk in batches(paths, args.batch):
            began = time.time()
            images, readable = [], []
            for path in chunk:
                try:
                    with Image.open(os.path.join(args.dataset or '', path)) as image:
                        images.append(image.convert('RGB'))
                    readable.append(path)
                except (OSError, ValueError) as error:  # not an image Pillow can read
                    out.write(json.dumps({'image': path, 'error': f'unreadable image: {error}'}, ensure_ascii=False) + '\n')
            cards = pipeline.read(images, art_fill) if images else []
            seconds += time.time() - began
            for path, card in zip(readable, cards):
                if args.art and not card.get('error'):
                    save_art(path, card, args.art)
                out.write(json.dumps({'image': path, **card}, ensure_ascii=False) + '\n')
            done += len(chunk)
            if args.progress:
                print(json.dumps({'done': done, 'total': len(paths)}), file=sys.stderr, flush=True)
    print(f'{len(paths)} cards, {1000 * seconds / max(len(paths), 1):.0f} ms per card '
          f'(batches of {args.batch}, image decoding included)', flush=True)

    if args.dataset:
        subprocess.run(['node', os.path.join(ROOT, 'eval/cli.js'), '--dataset', args.dataset, '--split', args.split,
                        '--predictions', predictions, '--failures', args.failures,
                        '--report', os.path.join(args.out, 'report.json')], check=True)


if __name__ == '__main__':
    main()
