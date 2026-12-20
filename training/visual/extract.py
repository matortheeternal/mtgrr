"""Training data for the visual model (visual/train.py): for every card, the
labels its harness knows, and small images cut from it.

    .venv/bin/python -m training.visual.extract --dataset data/datasets/mixed-v1 --split train --out data/visual/mixed-v1
    .venv/bin/python -m training.visual.extract --dataset data/datasets/mixed-v1 --split val --out data/visual/mixed-v1
    .venv/bin/python -m training.visual.extract --dataset data/datasets/mixed-v1 --split val --out data/visual/mixed-v1 \
        --lines data/detector/det-3/val-mixed-v1-crnn-4-lines.jsonl --name val-found

Images (uint8 RGB, cut from the card scaled to 750 px wide, as the detector
sees it):
- thumb: the whole card, small. It finds split, aftermath and room cards,
  whose text is rotated, so they must be found before the detector runs, the
  renderer and the frame style (frame_of()). The rarity symbol is painted over: our MSE renders draw a
  plain square and our Card Conjurer renders an uncolored symbol, which real
  cards don't, so the renderer must not be told by them.
- rarity: the right end of the type bar, anchored on the first type line's
  baseline.
- indicator: the left end of the type bar, where a color indicator sits.
- face: the left end of the name bar, where a face symbol sits, anchored on
  the first name's baseline.
- watermark: the text box below the first type line, at a quarter of the
  size: a watermark is large and faint, drawn behind the text.
Windows keep a margin for training jitter, which stands in for the
detector's position error. A card without the line a window hangs from (no
type line; rotated text) has no window, and its labels for it are not used.

Labels: the renderer, the layout the thumb must find (normal, split,
aftermath, room), whether the card has Card Magician's clear frame (its art
runs under the frame, so the art box is wider: from the render label's Art
module), rarity, the color indicator's colors, the face symbol and the
watermark. Card Magician's answer keys give all of them; keys before
answer-key@3 come from renders without watermarks. MSE and Card Conjurer draw only
the main, planeswalker and saga layouts with no color indicator or face
symbol; their rarity comes from the cards they rendered (MSE's set files,
Card Conjurer's run.json). Card Conjurer's rarity is recorded but not drawn:
the harness gives it uncolored set symbols.
"""
import argparse
import glob
import json
import os
import re
from multiprocessing import Pool

import numpy as np
from PIL import Image

from training.detector.data import REGIONS, TRANSPOSE, WIDTH, read_split, read_views, scaled_card

RENDERERS = ['card-magician', 'mse', 'card-conjurer']
# Appended in order, so earlier models' outputs keep their meaning.
LAYOUTS = ['normal', 'split', 'aftermath', 'room', 'battle']
RARITIES = ['common', 'uncommon', 'rare', 'mythic', 'special']
COLORS = 'WUBRG'
# A Card Magician frame's colors (frame_colors()): the colors it shows, and
# whether it is gold, hybrid, a land's or an artifact's. Training ignores
# an UNKNOWN target.
FRAME_COLORS = [*COLORS, 'gold', 'hybrid', 'land', 'artifact']
UNKNOWN = -1
# Card Magician frame options that hide or change a frame's colors, and its
# Spotlight frames, which draw none.
HIDDEN_FRAMES = {'devoid', 'shifted', 'fnm'}
# The clear frame draws no color at all: the art shows where the frame would.
COLORLESS_FRAMES = {'clear'}
CLASSIC = 'magic/Classic/'
FACES = ['none', 'day', 'night', 'modal_front', 'modal_back', 'battle', 'back_triangle']
# Card Magician's frame styles: the era its template names carry.
FRAMES = ['M15', 'Classic', 'M20']
# Card Magician's watermarks, as harness/card-magician/project/watermarks.js
# lists them.
_GUILDS = ['wu', 'wr', 'ub', 'ur', 'bg', 'rg', 'wb', 'br', 'wg', 'ug']
WATERMARKS = ['none', *(f'mana/{c}' for c in 'wubrgc'),
              *(f'{group}/{guild}' for group in ('mana-pair', 'ravnica', 'og-ravnica', 'ancient-ravnica')
                for guild in _GUILDS),
              *(f'{group}/{name}' for group, names in (
                  ('strixhaven', ['lorehold', 'prismari', 'quandrix', 'silverquill', 'witherbloom']),
                  ('alara', ['bant', 'esper', 'grixis', 'jund', 'naya']),
                  ('capenna', ['brokers', 'cabaretti', 'maestros', 'obscura', 'riveteers']),
                  ('innistrad', ['gavony', 'kessig', 'nephalia', 'stensia']),
                  ('tarkir', ['abzan', 'jeskai', 'mardu', 'sultai', 'temur', 'atarka', 'dromoka', 'kolaghan',
                              'ojutai', 'silumgar']),
                  ('theros', ['akros', 'meletis', 'setessa']),
                  ('mirrodin', ['mirrodin', 'phyrexia']),
                  ('other', ['aetherprint', 'chaos', 'colorpie', 'desparked', 'foretell', 'jace-consortium',
                             'phyrexia', 'planeswalker', 'seekersofcarmot'])) for name in names)]


def template_of(row):
    """The card's template: Card Magician's, or mse/<stylesheet>."""
    if row.get('key'):
        return row['key']['template']
    if row.get('stylesheet'):
        return f"mse/{row['stylesheet']}"
    return None


# Card Magician's and MSE's classic frames share their artwork: a render
# doesn't tell them apart.
def classic(template):
    return bool(template) and (template.startswith('magic/Classic/') or template in ('mse/old', 'mse/old-token'))


def frame_of(template):
    """The frame style a template draws, or None where it is none of
    FRAMES: Card Magician's era (not Spotlight), MSE's M15 styles and its old
    styles, which share Card Magician's classic artwork. MSE's other styles and
    Card Conjurer's frames are not scored."""
    if not template:
        return None
    era = re.match(r'magic/([^/]+)/', template)
    if era:
        return era.group(1) if era.group(1) in FRAMES else None
    if classic(template):
        return 'Classic'
    return 'M15' if template.startswith('mse/m15-') else None


def same_renderer(a, b, template):
    """Whether two renderers count as the same when scoring."""
    either = {'card-magician', 'mse'}
    return a == b or (classic(template) and {a, b} <= either)


def same_watermark(a, b):
    """Whether two watermarks count as the same when scoring: the Ravnica
    guild symbols and their original versions differ only in detail."""
    def key(name):
        return 'ravnica/' + name.split('/', 1)[1] if name and name.startswith('og-ravnica/') else name
    return key(a) == key(b)

THUMB = (96, 134)  # width, height
# Windows in the 750 px card: (left, right) in x, (top, bottom) in y from the
# anchor's baseline, margins included. Card Magician draws the rarity symbol
# at x 650-694, y -33 to +11 from the type baseline; the color indicator at
# x 64-94, y -26 to +4; the face symbol at x 36-103, y -44 to +17 from the
# name's baseline. MSE and Card Conjurer draw theirs within a few pixels.
# A window with a scale is stored that much smaller (its size and margin in
# the stored pixels). Card Magician draws a watermark centered in the text
# box (x 56-694, y +13 to +333 from the type baseline on Main), at most 52%
# of its width and 78% of its height.
WINDOWS = {
    'rarity': {'anchor': 'type', 'x': (570, 750), 'y': (-68, 36)},
    'indicator': {'anchor': 'type', 'x': (24, 136), 'y': (-60, 28)},
    'face': {'anchor': 'name', 'x': (8, 140), 'y': (-72, 36)},
    'watermark': {'anchor': 'type', 'x': (22, 726), 'y': (-12, 356), 'scale': 4},
}
# The model sees each window less this margin, offset at random in training.
MARGIN = {'x': 12, 'y': 8}
CLEAR_ART_LEFT = 40
NAME_TO_TYPE = 534  # type baseline below the name's: 94 to 628 (M15), 81 to 612 (Classic)  # Card Magician's clear frame draws Main art from x 30, others from 56

MSE_RARITIES = {'common': 'common', 'uncommon': 'uncommon', 'rare': 'rare', 'mythic rare': 'mythic',
                'special': 'special'}


def window_shape(kind):
    window = WINDOWS[kind]
    scale = window.get('scale', 1)
    return (window['y'][1] - window['y'][0]) // scale, (window['x'][1] - window['x'][0]) // scale


def mse_rarities(root='data/mse'):
    """Card base name -> rarity, from every MSE run's set files (the card's
    notes hold its base name)."""
    found = {}
    for path in glob.glob(os.path.join(root, '*/batches/*/cards.mse-set/set')):
        with open(path, encoding='utf-8-sig') as file:
            for block in re.split(r'\ncard:\n', file.read())[1:]:
                notes = re.search(r'^\tnotes: (.*)$', block, re.M)
                rarity = re.search(r'^\trarity: (.*)$', block, re.M)
                if notes:
                    found[notes.group(1).strip()] = MSE_RARITIES.get(rarity.group(1).strip() if rarity else 'common')
    return found


def cc_rarities(root='data/card-conjurer'):
    found = {}
    for path in glob.glob(os.path.join(root, '*/run.json')):
        with open(path) as file:
            for card in json.load(file)['cards']:
                found[card['baseName']] = card['scryfall'].get('rarity') or 'common'
    return found


def base_name(image):
    return os.path.splitext(os.path.basename(image))[0]


def face_symbol(key):
    symbol = (key.get('faceSymbol') or '').split('/')[0]
    # Card Magician's SagaCreature template draws no face symbol.
    if not symbol or key['template'] == 'magic/M15/SagaCreature':
        return 'none'
    return symbol


def clear_frame(image_path):
    """Whether a Card Magician render has the clear frame: its label's Art
    module starts at the card's edge."""
    with open(os.path.splitext(image_path)[0] + '.json') as file:
        label = json.load(file)
    lefts = [module['box'][0] for module in label['modules'] if module['module'] == 'Art' and module['visible']]
    return int(label['card']['template'] == 'magic/M15/Main' and bool(lefts) and min(lefts) < CLEAR_ART_LEFT)


def frame_colors(appearance):
    """FRAME_COLORS targets for what a Card Magician frame draws, from the
    appearance of a face (.ai/visual/frame_colors.mjs: colors, gold, hybrid,
    land, artifact, color key, styles). A frame that hides its colors is
    unknown. What the frame code draws, where it differs from the colors:
    - three or more colors are plain gold, showing none;
    - the clear frame shows no color;
    - Classic gold covers both colors, and the artifact look covers the
      colors and hybrid split, unless its gradient is on the trim only;
      Classic draws no artifact look on a gold frame;
    - Classic's Eldrazi style draws any frame with the colorless key (a
      hybrid's too) as Eldrazi colorless;
    - M15's nyx trim covers the artifact look."""
    if not appearance:
        return None
    styles, template = appearance['styles'], appearance['template']
    if styles.get('frame') in HIDDEN_FRAMES or template.startswith('magic/Spotlight/'):
        return [UNKNOWN] * len(FRAME_COLORS)
    if styles.get('frame') in COLORLESS_FRAMES:
        return [0] * len(FRAME_COLORS)
    colors = appearance['colors'].upper() if len(appearance['colors']) <= 2 else ''
    flags = {flag: bool(appearance[flag]) for flag in ('gold', 'hybrid', 'land', 'artifact')}
    classic = template.startswith(CLASSIC)
    if classic and styles.get('colorlessStyle') == 'eldrazi' and appearance.get('colorKey') == 'c' and not flags['land']:
        return [0] * len(FRAME_COLORS)
    if classic and flags['gold'] and not flags['land']:
        colors = colors if styles.get('multicolorGradient') == 'trim' else ''
        flags['artifact'] = False
    if classic and flags['artifact'] and not flags['gold'] and not flags['land'] \
            and styles.get('artifactGradient') != 'trim':
        colors, flags['hybrid'] = '', False
    if not classic and styles.get('nyxStyle', 'disabled') != 'disabled':
        flags['artifact'] = False
    return [int(color in colors) for color in COLORS] + [int(flags[flag]) for flag in ('gold', 'hybrid', 'land', 'artifact')]


def labels(row, rarities, image_path, appearance=None):
    """The labels of one index row; None where the renderer doesn't draw it."""
    key = row.get('key')
    if key:
        layout = key['layout'] if key['layout'] in LAYOUTS else 'normal'
        if key['template'].endswith('/Battle'):  # a transforming battle's front, too
            layout = 'battle'
        indicator = key['fields'].get('colorIndicator') or []
        return {'renderer': 'card-magician', 'template': key['template'], 'layout': layout, 'clear': clear_frame(image_path),
                # Answer keys @4 and later key the printed rarity apart from the symbol's.
                'rarity': key['fields'].get('raritySymbol', key['fields'].get('rarity')), 'indicator': [int(color in indicator) for color in COLORS],
                'face': face_symbol(key), 'watermark': key['fields'].get('watermark') or 'none',
                'frameColor': frame_colors(appearance)}
    renderer = row['renderer']
    # MSE's split cards and battles export landscape, its aftermath cards
    # portrait with one half sideways; Card Conjurer draws no rotated layout.
    layout = row.get('layout') if row.get('layout') in LAYOUTS else 'normal'
    return {'renderer': renderer, 'template': template_of(row), 'layout': layout, 'clear': 0,
            'rarity': rarities[renderer].get(base_name(row['image'])) if renderer == 'mse' else None,
            'rarityRendered': rarities[renderer].get(base_name(row['image'])),
            'indicator': [0] * len(COLORS), 'face': 'none', 'watermark': 'none', 'frameColor': None}


def anchors(lines, scale):
    """Baselines of the first type line and the first name, in 750 px. A
    card with a blank type line has its type bar where a normal card's is,
    NAME_TO_TYPE below the name."""
    found = {}
    for region in ('type', 'name'):
        baselines = [line['baseline'] * scale for line in lines if line['region'] == region]
        if baselines:
            found[region] = min(baselines)
    if 'type' not in found and 'name' in found:
        found['type'] = found['name'] + NAME_TO_TYPE
    return found


def cut(image, kind, anchor):
    window = WINDOWS[kind]
    box = (window['x'][0], round(anchor + window['y'][0]), window['x'][1], round(anchor + window['y'][1]))
    pixels = image.crop(box)  # outside the card is black
    if window.get('scale'):
        pixels = pixels.resize((pixels.width // window['scale'], pixels.height // window['scale']),
                               Image.Resampling.BOX)
    return np.asarray(pixels)


def extract(task):
    """(image path, its upright lines in the file's pixels or None, the
    lines the detector finds on it for a card with rotated text, and the
    turns of a sideways card's view) -> card_inputs(). A card with rotated
    text has its thumb cut with the lines the detector finds, as at
    inference; a sideways card (a meld half) has its windows cut from its
    view turned upright (sideways_view()), from the lines found there."""
    path, lines, found, turn = task
    with Image.open(path) as image:
        image = image.convert('RGB')
    card, scale = scaled_card(image)
    if found is None:
        return card_inputs(card, lines, scale)
    thumb = card_inputs(card, found, scale)[0]
    if not turn:
        return thumb, {}, {}
    view, scale = sideways_view(image, turn)
    _, windows, anchors = card_inputs(view, lines, scale)
    regions = {line['region'] for line in lines}
    return thumb, {kind: pixels for kind, pixels in windows.items() if WINDOWS[kind]['anchor'] in regions}, anchors


def sideways_view(image, turn):
    """A sideways card turned upright, scaled to the detector's width (a meld
    half is half a card drawn larger), and the scale from the turned file."""
    view = image.transpose(TRANSPOSE[turn])
    scale = WIDTH / view.width
    return view.resize((WIDTH, round(view.height * scale)), Image.Resampling.BICUBIC), scale


def card_inputs(image, lines, scale=1.0):
    """The thumb, the windows the lines anchor (with their margins) and the
    anchors, for a card scaled to 750 px wide (detector/data.py scaled_card)
    and its lines, scaled by `scale` to it."""
    found = anchors(lines, scale) if lines is not None else {}
    windows = {}
    for kind, window in WINDOWS.items():
        if window['anchor'] in found:
            windows[kind] = cut(image, kind, found[window['anchor']])
    thumb_source = image.copy()
    if 'type' in found:  # paint over the rarity symbol
        x0, x1 = WINDOWS['rarity']['x']
        y = found['type']
        thumb_source.paste((128, 128, 128), (x0 + MARGIN['x'], round(y - 56), x1 - MARGIN['x'], round(y + 28)))
    thumb = np.asarray(thumb_source.resize(THUMB, Image.Resampling.BOX))
    return thumb, windows, found


def found_lines(path):
    """Lines the detector found (detector/evaluate.py --lines-out), by image."""
    with open(path) as file:
        return {row['image']: row['lines'] for row in map(json.loads, file)}


def task_of(dataset, image, lines, found_rotated, views):
    """extract()'s task for an image."""
    path = os.path.join(dataset, image)
    if image not in found_rotated:
        return path, lines.get(image), None, None
    turn, view = views.get(image, (None, None))
    return path, view, found_rotated[image], turn


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', required=True)
    parser.add_argument('--split', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--lines', help='found lines to anchor windows on; default: the labelled lines')
    parser.add_argument('--name', help='output name; default: the split')
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--frame-colors', help="Card Magician frames' appearances (.ai/visual/frame_colors.mjs)")
    parser.add_argument('--found-rotated', help='lines the detector finds on the cards with rotated text')
    args = parser.parse_args()
    name = args.name or args.split

    with open(os.path.join(args.dataset, 'index', f'{args.split}.jsonl')) as file:
        rows = [json.loads(line) for line in file if line.strip()]
    if args.lines:
        lines = found_lines(args.lines)
    else:
        lines = {image: [{**line, 'region': REGIONS[line['region']]} for line in image_lines]
                 for image, image_lines in read_split(args.dataset, args.split).items()}
    rarities = {'mse': mse_rarities(), 'card-conjurer': cc_rarities()}
    appearances = {}
    if args.frame_colors:
        with open(args.frame_colors) as file:
            appearances = {record['image']: record for record in map(json.loads, file)}
    found_rotated = found_lines(args.found_rotated) if args.found_rotated else {}
    sideways = {row['image'] for row in rows if (row.get('key') or {}).get('options', {}).get('meldStyle')}
    views = {}
    if not args.lines and sideways:
        views = {image: (k, [{**line, 'region': REGIONS[line['region']]} for line in view_lines])
                 for image, k, view_lines in read_views(args.dataset, args.split) if image in sideways and k}

    os.makedirs(args.out, exist_ok=True)
    count = len(rows)
    arrays = {'thumb': np.lib.format.open_memmap(os.path.join(args.out, f'{name}-thumb.npy'), 'w+', np.uint8,
                                                 (count, THUMB[1], THUMB[0], 3))}
    for kind in WINDOWS:
        arrays[kind] = np.lib.format.open_memmap(os.path.join(args.out, f'{name}-{kind}.npy'), 'w+', np.uint8,
                                                 (count, *window_shape(kind), 3))
    tasks = [task_of(args.dataset, row['image'], lines, found_rotated, views) for row in rows]
    missing = 0
    with Pool(args.workers) as pool, open(os.path.join(args.out, f'{name}.jsonl'), 'w') as out:
        for index, (thumb, windows, found) in enumerate(pool.imap(extract, tasks, chunksize=16)):
            row = rows[index]
            arrays['thumb'][index] = thumb
            for kind, pixels in windows.items():
                arrays[kind][index] = pixels
            record = {'image': row['image'], 'source': row['image'].split('/')[1] if row['image'].startswith('runs/') else 'all',
                      **labels(row, rarities, tasks[index][0], appearances.get(row['image'])),
                      'windows': sorted(windows), 'anchors': found}
            if record['renderer'] == 'mse' and record['rarity'] is None:
                missing += 1
            out.write(json.dumps(record, ensure_ascii=False) + '\n')
            if index % 5000 == 0:
                print(f'{index}/{count}', flush=True)
    for array in arrays.values():
        array.flush()
    print(f'{count} cards, {missing} MSE cards without a rarity', flush=True)


if __name__ == '__main__':
    main()
