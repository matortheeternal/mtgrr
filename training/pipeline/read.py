"""Reads card images into card JSON: the whole pipeline, with nothing taken
from an answer key.

    .venv/bin/python -m training.pipeline.read card.png other.jpg --out cards.jsonl
    .venv/bin/python -m training.pipeline.read --dataset data/datasets/cm-m15-v3 --split val --out data/pipeline/v1-cm-v3-val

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
   visual model is less than 90% sure of the symbol). "illustrator" is the
   footer's artist credit, without the "Illus." Classic templates print.
6. The art's place follows from the template (layout/art.py): "art" lists
   each art slot's box, [left, top, width, height] in the image's pixels.
   With --art DIR, each is also cut out and saved as a PNG named after the
   image (" - Top" and " - Bottom" for split halves), and its entry gets a
   "file". A cut is the whole box, with what the frame covers left
   transparent (--art-fill black to fill it instead).

With --onnx, the models exported by export/to_onnx.py run in ONNX Runtime
on the CPU instead of PyTorch, as an app without Python would run them.

Rotated text is read in a view of the image turned upright: Card
Magician's split, room and aftermath halves and its battles, which it
exports portrait. Split, aftermath and room cards give their halves as
parts "top" and "bottom", with empty card fields. A card drawn sideways
(either half of a meld card) is read turned, and gets "meldStyle" ("top"
for the half with the name, "bottom" for the other) and no art. A file that
isn't a readable image, or shows no card (no name or type line found: a card
back, a blank), gets a line {"image", "error"}. Each output line has
the image path as given; --progress writes {"done", "total"} lines to stderr
after each batch.
"""
import argparse
import json
import os
import subprocess
import sys
import time

import numpy as np
import torch
from PIL import Image

from training.assembly import assemble as assembly
from training.defaults import MODELS, ROOT
from training.detector.data import TRANSPOSE, WIDTH, card_tensor, rescale, scaled_card
from training.detector.detect import crop_line, detect
from training.detector.evaluate import Reader, recognizer_crops
from training.detector import masks as text_masks
from training.detector.model import load as load_detector
from training.layout.art import art_boxes, cut, load_visibility, visibility_for
from training.layout.rules import FACE_LAYOUTS, battle_face, card_facts, facts, framed_template
from training.visual.extract import WINDOWS, card_inputs
from training.visual.predict import VisualModel

NOT_A_CARD = 'not a card: no name or type line found'
# Quarter turns (counterclockwise, detector/data.py TURNS) that make a rotated
# layout's text upright in a portrait export: Card Magician's split and room
# halves and battles run up the card; an aftermath card's top half is
# upright and its bottom half runs down. Landscape exports (MSE's battles
# and split cards) have their text upright already, and their footer runs up
# the card: it is read a quarter turn away, for the rarity letter.
TEXT_TURNS = {'split': (3,), 'room': (3,), 'aftermath': (0, 1), 'battle': (3,)}
FOOTER_TURN = 1
HALVES = ('split', 'room')
FOOTER_REGIONS = ('rarity', 'number', 'illustrator')
# What the visual model's windows say (visual/extract.py WINDOWS), and the
# line a window hangs from.
WINDOW_FACTS = ('rarity', 'rarityConfidence', 'indicator', 'face', 'watermark')
# A meld card's halves are drawn sideways, their text a quarter turn from upright.
SIDEWAYS = (1,)
FIELDS = ['name', 'manaCost', 'typeLine', 'rulesText', 'preText', 'postText', 'flavorText', 'power', 'toughness',
          'loyalty', 'defense', 'colorIndicator', 'rarity', 'watermark', 'illustrator']


class OnnxNet:
    """An exported model in ONNX Runtime, called like its PyTorch original."""

    def __init__(self, path, regions=None, stride=None):
        import onnxruntime
        self.session = onnxruntime.InferenceSession(path, providers=['CPUExecutionProvider'])
        self.input = self.session.get_inputs()[0].name
        self.float_input = self.session.get_inputs()[0].type == 'tensor(float)'
        self.names = [spec.name for spec in self.session.get_inputs()]
        self.regions, self.stride = regions, stride

    def __call__(self, inputs, widths=None):
        array = inputs.detach().cpu().numpy()
        feeds = {self.input: np.ascontiguousarray(array.astype(np.float32) if self.float_input else array)}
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

    def detect(self, cards):
        """Lines the detector finds on scaled card images, one batch per tensor
        shape (a landscape export is wider than it is tall)."""
        tensors = [card_tensor(card, (card, 1)) for card in cards]
        found_all = [None] * len(cards)
        for shape in dict.fromkeys(tensor.shape for tensor, _, _ in tensors):
            group = [index for index, (tensor, _, _) in enumerate(tensors) if tensor.shape == shape]
            batch = torch.stack([tensors[index][0] for index in group]).to(self.device)
            found = detect(self.detector, batch.contiguous(memory_format=torch.channels_last),
                           [tensors[index][1] for index in group])
            for index, lines in zip(group, found):
                found_all[index] = lines
        return found_all

    def sideways(self, scaled, indices):
        """{card index: (turns, lines)} for the given cards (no upright name or
        type line) whose text reads upright a quarter turn away (a meld
        card's halves), with the view that has the most card text."""
        tries = [(index, k) for index in indices for k in SIDEWAYS]
        best = {}
        for (index, k), found in zip(tries, self.detect([turned(scaled[index][0], k) for index, k in tries])):
            if card_text(found) > card_text(best.get(index, (0, []))[1]):
                best[index] = (k, found)
        return best

    def half_rarity(self, cards):
        """The set symbol's rarity of split and room cards exported portrait,
        from the top half's window: their footer may print no letter."""
        halves = {index: inputs for index, entry in enumerate(cards) if entry['card']['layout'] in HALVES
                  and (inputs := half_inputs(entry)) is not None}
        for index, seen in zip(halves, self.visual.predict(list(halves.values()))):
            cards[index]['card'].update(rarity=seen['rarity'], rarityConfidence=seen['rarityConfidence'])

    def read(self, images, art_fill=False):
        """Card JSON for a batch of open RGB images. With art_fill (None for
        transparent, or an RGB color), each art entry also gets its cut
        ("image", a PIL image, layout/art.py cut())."""
        scaled = [scaled_card(image) for image in images]
        found_all = self.detect([card for card, _ in scaled])
        seen_all = self.visual.predict([VisualModel.inputs(*card_inputs(card, found)[:2])
                                        for (card, _), found in zip(scaled, found_all)])
        upright = [card_facts(facts(found), seen) for found, seen in zip(found_all, seen_all)]
        sideways = self.sideways(scaled, [index for index, (card, found) in enumerate(zip(upright, found_all))
                                          if card['layout'] not in TEXT_TURNS and not has_name_or_type(found)])
        for index, seen in zip(sideways, self.visual.predict([sideways_inputs(scaled[index][0], *sideways[index])
                                                              for index in sideways])):
            seen_all[index] = {**{fact: value for fact, value in seen_all[index].items()
                                  if fact not in WINDOW_FACTS}, **seen}
        cards = []
        for index, (image, (card_image, scale), found, seen) in enumerate(zip(images, scaled, found_all, seen_all)):
            turn, found = sideways.get(index, (0, found))
            card = card_facts(facts(found), seen) if turn else upright[index]
            card.update(turn=turn, **text_views(card, image, turn))
            if turn:
                card['meldStyle'] = 'top' if any(line['region'] == 'name' for line in found) else 'bottom'
            elif card['textTurns'] == (0,) and not has_name_or_type(found):
                card['error'] = NOT_A_CARD
            cards.append({'card': card, 'image': turned(image, turn), 'scaled': turned(card_image, turn),
                          'scale': scale, 'found': {0: found}, 'seen': seen})
        views = [(index, k) for index, entry in enumerate(cards) for k in entry['card']['views'] if k]
        for (index, k), found in zip(views, self.detect([turned(cards[index]['scaled'], k) for index, k in views])):
            cards[index]['found'][k] = found
            card = cards[index]['card']
            if card['layout'] == 'battle' and k in card['textTurns'] and battle_face(found):
                card['faceSymbol'] = 'battle'
        self.half_rarity(cards)
        crops, owners = [], []
        for index, entry in enumerate(cards):
            for k, kept in view_lines(entry, self.masks).items():
                view = turned(entry['image'], k)
                for line in kept:
                    crops.append(recognizer_crops.cut(view, crop_line(rescale(line, 1 / entry['scale']))))  # file px
                    owners.append((index, k, line))
        read_all = [{k: [] for k in entry['card']['views']} for entry in cards]
        for (index, k, line), text in zip(owners, self.reader.read(crops) if crops else []):
            read_all[index][k].append({**line, 'text': text})
        results = []
        for image, entry, lines in zip(images, cards, read_all):
            card, scale, seen = entry['card'], entry['scale'], entry['seen']
            if card['layout'] not in TEXT_TURNS and lines[0]:  # the rules again, with the text (layout/rules.py: lands, levelers)
                card = {**card, **card_facts(facts(lines[0]), seen)}
            card['art'] = []
            for slot_index, (slot, box) in enumerate(() if card['turn'] else
                                                     art_boxes(card, entry['found'][0], clear=seen.get('clear', False))):
                entry_art = {'slot': slot, 'box': [round(value / scale) for value in box]}
                if art_fill is not False:
                    shown = visibility_for(self.art_maps, card['sourceTemplate'], slot_index, box)
                    entry_art['image'] = cut(image, entry_art['box'], shown, art_fill)
                card['art'].append(entry_art)
            results.append((card, {k: [rescale(line, 1 / scale) for line in view] for k, view in lines.items()}))
        return [self.assemble(card, views) for card, views in results]

    @staticmethod
    def assemble(card, views):
        """A card's JSON from its facts and its read lines, {turns: lines in
        the pixels of the image so turned}."""
        if card.get('error'):
            return {'error': card['error']}
        layout = FACE_LAYOUTS.get(card['faceSymbol'], card['layout']) if card['layout'] == 'battle' else card['layout']
        result = {'renderer': card['renderer'], 'layout': layout,
                  'template': framed_template(card['template'], card.get('frame')),
                  'faceSymbol': card['faceSymbol'], 'art': card['art']}
        if card.get('frameColor'):
            result['frameColor'] = card['frameColor']
        if card.get('meldStyle'):
            result['meldStyle'] = card['meldStyle']
        template, turns = card['sourceTemplate'], card['textTurns']
        if card['layout'] in ('split', 'room'):
            bottom, top = assembly.halves(views[turns[-1]])
            assembled = assembly.assemble_parts({'top': top, 'bottom': bottom}, template)
        elif card['layout'] == 'aftermath' and len(turns) == 2:
            assembled = assembly.assemble_parts({'top': views[turns[0]], 'bottom': views[turns[1]]}, template)
        else:  # a battle exported portrait is read turned
            assembled = assembly.assemble(views[turns[0]], template)
        lines = [line for k in sorted(views) for line in views[k]]
        rarity = assembly.rarity(lines, card['rarity'], card.get('rarityConfidence'), card['layout'],
                                 assembled['fields'].get('typeLine'))
        credit = next(filter(None, (assembly.illustrator(views[k], result['template']) for k in sorted(views))), None)
        fields = {**assembled['fields'], 'colorIndicator': card['colorIndicator'], 'rarity': rarity['rarity'],
                  'watermark': card['watermark'], 'illustrator': credit}
        result['fields'] = {field: fields.get(field) for field in FIELDS}
        result['rarityFrom'] = rarity['from']
        if rarity['uncertain']:
            result['rarityUncertain'] = True
        if assembled.get('parts'):
            result['parts'] = assembled['parts']
        return result


def turned(image, k):
    """An image turned k quarter turns counterclockwise (detector/data.py TURNS)."""
    return image.transpose(TRANSPOSE[k]) if k else image


def has_name_or_type(lines):
    return any(line['region'] in ('name', 'type') for line in lines)


def card_text(lines):
    """How much card text (name, type, rules, flavor) a view's lines hold."""
    return sum(line['region'] in ('name', 'type', 'rules', 'flavor') for line in lines)


def text_views(card, image, turn=0):
    """{textTurns, views}: the views of a card whose lines are read, as
    quarter turns (0 is the image as given, or as turned upright for a
    sideways card), and those of them its text is read in. A rotated layout
    exported portrait has its text's views (TEXT_TURNS); one exported
    landscape has its text upright and its footer a quarter turn away."""
    if turn or card['layout'] not in TEXT_TURNS:
        return {'textTurns': (0,), 'views': (0,)}
    if image.height <= image.width:
        return {'textTurns': (0,), 'views': (0, FOOTER_TURN)}
    turns = TEXT_TURNS[card['layout']]
    return {'textTurns': turns, 'views': tuple(sorted({0, *turns}))}


def half_inputs(entry):
    """The rarity window of a split or room card's top half (the right half
    of its text's view), scaled as a whole card, or None if the half shows
    no type line."""
    k = entry['card']['textTurns'][-1]
    if not k:
        return None
    found = entry['found'][k]
    middle = assembly.half_line(found)
    top = [line for line in found if middle is not None and line['left'] >= middle]
    if not any(line['region'] == 'type' for line in top):
        return None
    view = turned(entry['scaled'], k)
    view = view.crop((round(middle), 0, view.width, view.height))
    scale = WIDTH / view.width
    view = view.resize((WIDTH, round(view.height * scale)), Image.Resampling.BICUBIC)
    shifted = [{**line, 'left': line['left'] - round(middle), 'right': line['right'] - round(middle)} for line in top]
    _, windows, _ = card_inputs(view, shifted, scale)
    return {'rarity': VisualModel.inputs(None, {'rarity': windows['rarity']})['rarity']}


def sideways_inputs(card_image, k, found):
    """The visual model's windows of a sideways card turned upright: a meld
    half, which is half a card drawn larger, scaled so the whole card would
    be the detector's width. A window hangs only from a line found."""
    view = turned(card_image, k)
    scale = WIDTH / view.width
    view = view.resize((WIDTH, round(view.height * scale)), Image.Resampling.BICUBIC)
    thumb, windows, anchors = card_inputs(view, found, scale)
    regions = {line['region'] for line in found}
    shown = {kind: pixels for kind, pixels in windows.items() if WINDOWS[kind]['anchor'] in regions}
    return {kind: pixels for kind, pixels in VisualModel.inputs(thumb, shown).items() if kind != 'thumb'}


def mask_for(card, masks):
    """The text mask of the card's template in the frame style seen (a
    Classic saga's footer sits apart from an M15 saga's), or else of the
    template it is read as."""
    framed = masks.get(framed_template(card['sourceTemplate'], card.get('frame')))
    return framed if framed is not None else masks.get(card['sourceTemplate'])


def view_lines(entry, masks):
    """{turns: lines to read} of a card: the lines found as given that its
    template's text mask keeps, all the lines of its text's turned views and
    of a sideways card (the masks are of upright portrait text), and the
    rarity letter, collector number and artist credit of a footer's view."""
    card = entry['card']
    if card.get('error'):
        return {}
    found = entry['found'][0]
    kept = {0: found if card['turn'] else text_masks.keep(found, mask_for(card, masks))}
    for k in card['views'][1:]:
        kept[k] = entry['found'][k] if k in card['textTurns'] else \
            [line for line in entry['found'][k] if line['region'] in FOOTER_REGIONS]
    return kept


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
    parser.add_argument('--sample', help='with --dataset, read only the images this file lists (eval/sample.py)')
    parser.add_argument('--out', required=True, help='JSON lines for images; a directory for a dataset')
    parser.add_argument('--batch', type=int, default=8)
    parser.add_argument('--failures', default='20')
    parser.add_argument('--progress', action='store_true', help='report progress on stderr')
    parser.add_argument('--art', help='also save each card\'s art, cut out, as PNGs in this folder')
    parser.add_argument('--art-fill', choices=['transparent', 'black'], default='transparent',
                        help='what goes where the frame covers the art')
    parser.add_argument('--onnx', help='run the ONNX models exported to this folder (export/to_onnx.py), on the CPU')
    for name, path in MODELS.items():
        parser.add_argument(f'--{name}', default=path)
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
        if args.sample:
            with open(args.sample) as file:
                listed = {line.strip() for line in file}
            paths = [path for path in paths if path in listed]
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
                        '--report', os.path.join(args.out, 'report.json'),
                        *(['--only-predicted'] if args.sample else [])], check=True)


if __name__ == '__main__':
    main()
