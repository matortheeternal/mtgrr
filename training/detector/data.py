"""Card images and the maps the line detector learns, made from the dataset's
line labels (recognizer/extractLines.js).

The detector predicts, at half resolution:
- a line core: the x-height band of each line, from its first glyph to its
  last (for a mana cost, the middle of the symbols). Cores of neighbouring
  lines never touch, so each line is one connected blob;
- on core pixels, the distance down to the line's baseline and the line's
  font size, both in em, so a blob gives the line's exact geometry;
- on core pixels, the line's region class.

Lines are in image pixels: `baseline` (y), `left` and `right` (x), `em` (font
size, or a mana cost's symbol height) and `region` (an index into REGIONS).

Every card is scaled to WIDTH px wide before detection, as an import does:
Card Conjurer exports at 2010 px, MSE by default at 375 px. Labels stay in
the file's own pixels, so recognizer crops can be cut at full resolution.
"""
import json
import os
from collections import defaultdict

import numpy as np
import torch
from PIL import Image
from torch.utils.data import Dataset

STRIDE = 2
MULTIPLE = 32
WIDTH = 750
# Crop extent around the baseline in em, as recognizer crops are cut (lines.js).
LINE_TOP, LINE_BOTTOM = 1.0, 0.35
# Core band in em above the baseline (about the x-height); for a mana cost, the
# middle half of the symbols.
CORE_TOP, CORE_BOTTOM = 0.45, 0.05
SYMBOL_CORE = 0.25

# The footer's parts (labels/visibleText.js FOOTER_PARTS) come last, so the
# first classes keep their indices in earlier models.
FOOTER = ['rarity', 'number', 'setLanguage', 'illustrator', 'designer', 'footnote', 'legal']
# A battle's defense shield was added after the footer.
REGIONS = ['name', 'cost', 'type', 'rules', 'flavor', 'pre', 'pt', 'loyalty', 'loyaltyCost', 'chapter', *FOOTER,
           'defense']
# Flavor text is not a primary field. Reminder text ('pre') is: a card can set
# its own (answer-key preText), and a misread standard one reads as a custom one.
# The footer's rarity character is the card's rarity; the rest of the footer
# is read but not primary.
SECONDARY = {'flavor', *(part for part in FOOTER if part != 'rarity')}
# Regions scored as one: "Not for sale" and the like is printed as a legal line
# by some templates and a footnote by others, in the same place.
SAME_REGION = {'footnote': 'legal'}


def same_region(a, b):
    return SAME_REGION.get(a, a) == SAME_REGION.get(b, b)


def region_class(region, part=None):
    if part == 'loyaltyCost':  # a planeswalker ability's cost badge
        return part
    key = region.split('.')[-1]
    if key.startswith('Footer:'):  # Footer:renderInfo/number, Footer:renderLegal/legal, ...
        part = key.rsplit('/', 1)[-1]
        if part in FOOTER:
            return part
    if key == 'Name':
        return 'name'
    if key == 'Cost':
        return 'cost'
    if key == 'Type':
        return 'type'
    if key.startswith('PT'):
        return 'pt'
    if key == 'Loyalty':
        return 'loyalty'
    if key == 'Defense':
        return 'defense'
    if key.endswith('/chapter'):  # a saga chapter's number badge
        return 'chapter'
    if key.endswith('/flavor'):
        return 'flavor'
    if key.endswith('/pre'):
        return 'pre'
    if key.endswith('/post'):  # a saga creature's text below its type line
        return 'rules'
    if key.endswith('/rules'):
        return 'rules'
    raise ValueError(f'unknown region {region}')


def is_rotated(line):
    _, b, c, _, _, _ = line['matrix']
    return b != 0 or c != 0


# Quarter turns that make text upright, by the direction it runs in the
# image (the paint matrix's first column, rounded): PIL transposes.
TURNS = {(1, 0): 0, (0, 1): 1, (-1, 0): 2, (0, -1): 3}
TRANSPOSE = {1: Image.Transpose.ROTATE_90, 2: Image.Transpose.ROTATE_180, 3: Image.Transpose.ROTATE_270}


def turns(line):
    """Counterclockwise quarter turns of the image that make a line upright."""
    a, b = line['matrix'][:2]
    scale = max(abs(a), abs(b))
    return TURNS[(round(a / scale), round(b / scale))]


def turn_matrix(matrix, k, width, height):
    """A paint matrix [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y
    + f) after the image (width x height) turns k times counterclockwise."""
    a, b, c, d, e, f = matrix
    if k == 1:  # (x, y) -> (y, width - x)
        return [b, -a, d, -c, f, width - e]
    if k == 2:  # (x, y) -> (width - x, height - y)
        return [-a, -b, -c, -d, width - e, height - f]
    if k == 3:  # (x, y) -> (height - y, x)
        return [-b, a, -d, c, height - f, e]
    return list(matrix)


def image_line(line):
    """A labelled line in image pixels."""
    a, _, _, d, e, f = line['matrix']
    left, top, right, bottom = line['box']
    if line['fontSize']:
        em = d * line['fontSize']
        baseline = d * (bottom - LINE_BOTTOM * line['fontSize']) + f
    else:  # a line of symbols: its box is the symbols' band
        em = d * (bottom - top)
        baseline = d * bottom + f
    return {'baseline': baseline, 'left': a * left + e, 'right': a * right + e, 'em': em,
            'region': REGIONS.index(region_class(line['region'], line.get('part'))), 'text': line['text'],
            'symbols': not line['fontSize'],
            'label': {'box': line['box'], 'matrix': line['matrix'], 'fontSize': line['fontSize'],
                      'region': line['region']}}


def core_rows(line):
    if line['symbols']:
        return line['baseline'] - (1 - SYMBOL_CORE) * line['em'], line['baseline'] - SYMBOL_CORE * line['em']
    return line['baseline'] - CORE_TOP * line['em'], line['baseline'] - CORE_BOTTOM * line['em']


def targets(lines, height, width):
    """Maps at 1/STRIDE resolution: core (0/1), baseline offset and log font
    size (em), and region (-1 off cores)."""
    h, w = height // STRIDE, width // STRIDE
    core = np.zeros((h, w), np.float32)
    offset = np.zeros((h, w), np.float32)
    size = np.zeros((h, w), np.float32)
    region = np.full((h, w), -1, np.int64)
    ys = (np.arange(h) + 0.5) * STRIDE
    for line in lines:
        top, bottom = core_rows(line)
        y0, y1 = int(np.floor(top / STRIDE)), int(np.ceil(bottom / STRIDE))
        x0, x1 = int(np.floor(line['left'] / STRIDE)), int(np.ceil(line['right'] / STRIDE))
        y0, y1, x0, x1 = max(y0, 0), min(y1, h), max(x0, 0), min(x1, w)
        if y1 <= y0 or x1 <= x0:
            continue
        core[y0:y1, x0:x1] = 1
        offset[y0:y1, x0:x1] = ((line['baseline'] - ys[y0:y1]) / line['em'])[:, None]
        size[y0:y1, x0:x1] = np.log(line['em'])
        region[y0:y1, x0:x1] = line['region']
    return core, offset, size, region


def read_split(dataset, split):
    """Image path -> its lines, for indexed images with no rotated text (split,
    aftermath and room halves come upright from the template stage)."""
    with open(os.path.join(dataset, 'index', f'{split}.jsonl')) as file:
        images = [json.loads(line)['image'] for line in file if line.strip()]
    lines = defaultdict(list)
    rotated = set()
    with open(os.path.join(dataset, 'lines', f'{split}.jsonl')) as file:
        for text in file:
            if not text.strip():
                continue
            line = json.loads(text)
            if is_rotated(line):
                rotated.add(line['image'])
            else:
                lines[line['image']].append(image_line(line))
    return {image: lines[image] for image in images if image not in rotated}


def read_views(dataset, split):
    """(image path, turns, lines) for every view of an indexed image with text
    upright in it: the image as it is, and for cards with rotated text (split,
    aftermath and room halves, battles) the image turned so that text is
    upright. A view's lines are its upright ones; text running another way
    is background, as the pipeline turns such cards before detection."""
    with open(os.path.join(dataset, 'index', f'{split}.jsonl')) as file:
        images = [json.loads(line)['image'] for line in file if line.strip()]
    by_image = defaultdict(lambda: defaultdict(list))
    with open(os.path.join(dataset, 'lines', f'{split}.jsonl')) as file:
        for text in file:
            if text.strip():
                line = json.loads(text)
                by_image[line['image']][turns(line)].append(line)
    views = []
    for image in images:
        groups = by_image.get(image) or {0: []}
        size = None
        for k, labels in sorted(groups.items()):
            if k and size is None:
                with Image.open(os.path.join(dataset, image)) as opened:
                    size = opened.size
            turned = [{**label, 'matrix': turn_matrix(label['matrix'], k, *size)} if k else label
                      for label in labels]
            views.append((image, k, [image_line(label) for label in turned]))
    return views


def rescale(line, scale):
    """A line with its geometry scaled, between a file's pixels and the detector's."""
    return {**line, **{key: line[key] * scale for key in ('baseline', 'left', 'right', 'em')}}


_scales = {}


def image_scale(path):
    """The scale from an image file's pixels to the detector's (scaled_card)."""
    if path not in _scales:
        with Image.open(path) as image:
            _scales[path] = WIDTH / min(image.size)
    return _scales[path]


def load_image(path):
    """RGB in [-0.5, 0.5] scaled to WIDTH px wide and padded to a multiple of
    32, its size, and the scale from the file's pixels."""
    with Image.open(path) as image:
        return card_tensor(image.convert('RGB'))


def scaled_card(image):
    """An RGB image scaled to WIDTH px across its short side (its width, but
    for a landscape export such as MSE's split cards and battles), and the
    scale from its pixels."""
    short = min(image.width, image.height)
    scale = WIDTH / short
    if short != WIDTH:
        image = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.BICUBIC)
    return image, scale


def card_tensor(image, scaled=None):
    """load_image() for an open RGB image (and, if done already, its
    scaled_card())."""
    image, scale = scaled or scaled_card(image)
    pixels = np.asarray(image, dtype=np.float32) / 255 - 0.5
    height, width = pixels.shape[:2]
    padded = np.zeros((-(-height // MULTIPLE) * MULTIPLE, -(-width // MULTIPLE) * MULTIPLE, 3), np.float32)
    padded[:height, :width] = pixels
    return torch.from_numpy(padded).permute(2, 0, 1), (height, width), scale


def load_view(path, k):
    """load_image() for an image turned k times counterclockwise. The scale
    comes from the image as exported, so turned text keeps its size."""
    with Image.open(path) as image:
        image, scale = scaled_card(image.convert('RGB'))
        if k:
            image = image.transpose(TRANSPOSE[k])
        return card_tensor(image, (image, scale))


class Cards(Dataset):
    """Detector training items: one per view (read_views)."""

    def __init__(self, dataset, split):
        self.dataset = dataset
        self.items = sorted(read_views(dataset, split))

    def __len__(self):
        return len(self.items)

    def shapes(self):
        """Each view's orientation (portrait or landscape), to batch alike."""
        shapes = []
        for image_path, k, _ in self.items:
            with Image.open(os.path.join(self.dataset, image_path)) as image:
                landscape = image.width > image.height
            shapes.append(int(landscape) ^ (k % 2))
        return shapes

    def __getitem__(self, index):
        image_path, k, lines = self.items[index]
        image, _, scale = load_view(os.path.join(self.dataset, image_path), k)
        if scale != 1:
            lines = [rescale(line, scale) for line in lines]
        maps = targets(lines, image.shape[1], image.shape[2])
        return (image, *(torch.from_numpy(m) for m in maps))
