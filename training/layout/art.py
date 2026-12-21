"""Where a card's art is drawn, so it can be cut out of the card image.

Boxes are [left, top, width, height] on a card scaled to 750 px wide, one per
art slot (Card Magician's names: "artImage", or "top.artImage" and
"bottom.artImage" on split and aftermath cards).

- Card Magician: measured from its renders' labels (the Art module) on all of
  cm-m15-v3 train (.ai/art/measure.py). Each template draws its art in one
  place, except that tokens and walkers can be taller or shorter: there the
  art ends a fixed distance above the type line, so the found type line sets
  its bottom edge. Colorless cards (and others set to it) use the clear frame,
  whose art runs under the frame: 1.4% of Main cards.
- MSE: the default options of its templates' image box (magic-m15-altered,
  -mainframe-planeswalker, -saga styles), at 375 px wide, doubled.
- Card Conjurer: its frame packs' artBounds (M15Regular, PlaneswalkerRegular,
  SagaRegular), as fractions of the card.

Frame parts drawn over the art (rounded corners, a token's arch, a room's
door panel, a clear frame's see-through edges) are left out of a cut: where
the art shows through each template was measured by rendering cards with
all-white and all-black art (art_visibility.py). A further 2 px of
art next to the frame is left out too (trim_edges.py), since the frame's
anti-aliased edge leaks onto it. A cut is cropped to the art that is left,
so its outermost rows and columns are art; pixels inside those bounds that
the frame covers (such as a rounded corner) are transparent (or a fill
color). Templates without a measured map (MSE, Card Conjurer for now) are
cut whole.
"""
import collections

import numpy as np
from PIL import Image

from training.layout.trim_edges import trim_edges

WIDTH, HEIGHT = 750, 1046
SHOWN = 250  # visibility (0-255) at which a pixel is the art itself
EDGE = 2  # art pixels next to the frame left out of a cut, at 750 px wide

BOXES = {
    'magic/M15/Main': [('artImage', 56, 116, 636, 469)],
    'magic/M15/Adventure': [('artImage', 56, 116, 636, 470)],
    'magic/M15/Token': [('artImage', 54, 118, 642, 588)],
    'magic/M15/Walker': [('artImage', 48, 100, 654, 483)],
    'magic/M15/Saga': [('artImage', 373, 112, 319, 768)],
    'magic/M15/SagaCreature': [('artImage', 373, 218, 319, 574)],
    'magic/M15/Class': [('artImage', 58, 112, 319, 768)],
    'magic/M15/Split': [('top.artImage', 100, 54, 299, 412), ('bottom.artImage', 100, 532, 299, 412)],
    'magic/M15/Aftermath': [('top.artImage', 58, 118, 634, 234), ('bottom.artImage', 412, 590, 214, 364)],
    'magic/M15/Room': [('artImage', 100, 54, 428, 896)],
    'mse/m15-altered': [('artImage', 58, 118, 632, 462)],
    'mse/m15-mainframe-planeswalker': [('artImage', 50, 104, 648, 856)],
    'mse/m15-saga': [('artImage', 376, 118, 314, 758)],
}
CLEAR = {'magic/M15/Main': [('artImage', 30, 116, 690, 468)]}
# Card Conjurer draws every template the harness uses with one text mask
# (cc/m15Regular), so its boxes go by the Card Magician template read.
CARD_CONJURER = {
    'magic/M15/Walker': (0.068, 0.101, 0.864, 0.8143),
    'magic/M15/Saga': (0.5, 0.1124, 0.4247, 0.7253),
    None: (0.0767, 0.1129, 0.8476, 0.4429),
}
# Templates whose art ends this far above the type line's baseline, in px.
ABOVE_TYPE = {'magic/M15/Main': 43, 'magic/M15/Adventure': 43, 'magic/M15/Token': 38, 'magic/M15/Walker': 41}
# A type line further than this from where it usually sits (as a share of
# the art's usual height) is not trusted to place the art.
ANCHOR_RANGE = (0.6, 1.4)

# Card Magician's M20 helpers and Spotlight maps, cut as the templates they
# were read as before they had their own: archetype and mechanic cards have no art.
BOXES.update({'magic/M20/Emblem': BOXES['magic/M15/Token'], 'magic/M20/MechanicEmblem': BOXES['magic/M15/Token'],
              'magic/Spotlight/Map': BOXES['magic/M15/Main']})
ABOVE_TYPE.update({'magic/M20/Emblem': ABOVE_TYPE['magic/M15/Token'], 'magic/Spotlight/Map': ABOVE_TYPE['magic/M15/Main']})


def template_boxes(card, clear=False):
    """The usual boxes for a card (layout/rules.py card_facts())."""
    if card['renderer'] == 'card-conjurer' and card['layout'] not in ('split', 'aftermath', 'room'):
        x, y, w, h = CARD_CONJURER.get(card['template'], CARD_CONJURER[None])
        return [('artImage', x * WIDTH, y * HEIGHT, w * WIDTH, h * HEIGHT)]
    source = card['sourceTemplate']
    return (clear and CLEAR.get(source)) or BOXES.get(source, [])


def art_boxes(card, lines, clear=False):
    """[(slot, [left, top, width, height])] at 750 px wide, for a card and the
    lines found on it (at 750 px wide)."""
    boxes = template_boxes(card, clear)
    gap = ABOVE_TYPE.get(card['sourceTemplate']) if card['renderer'] == 'card-magician' else None
    types = [line['baseline'] for line in lines if line['region'] == 'type']
    result = []
    for slot, left, top, width, height in boxes:
        if gap is not None and types:
            anchored = min(types) - gap - top
            if ANCHOR_RANGE[0] * height <= anchored <= ANCHOR_RANGE[1] * height:
                height = anchored
        result.append((slot, [left, top, width, height]))
    return result


def load_visibility(path):
    """{template: [(slot index, box, map)]} from art_visibility.py's file."""
    found = collections.defaultdict(list)
    with np.load(path) as file:
        for key in file.files:
            template, index, box = key.split('|')
            found[template].append((int(index), [int(value) for value in box.split(',')], file[key]))
    return found


def visibility_for(maps, template, index, box):
    """The measured map of this template's art slot nearest this box, or None."""
    options = [(sum(abs(a - b) for a, b in zip(known, box)), shown)
               for slot, known, shown in maps.get(template, []) if slot == index]
    return min(options, key=lambda option: option[0])[1] if options else None


def cut(image, box, visibility=None, fill=None):
    """The art in `box` ([left, top, width, height] in the image's pixels) as
    an RGBA image: the pixels where the art fully shows, and transparent (or
    `fill`, an RGB color) elsewhere. With a map, the image is cropped to the
    art that shows; without one, it is the whole box."""
    left, top, width, height = box
    art = image.convert('RGB').crop((left, top, left + width, top + height)).convert('RGBA')
    if visibility is None:
        return art
    shown = Image.fromarray(visibility).resize((width, height), Image.BILINEAR)
    pixels = np.array(art)
    pixels[..., 3] = np.where(np.array(shown) >= SHOWN, 255, 0)
    pixels[pixels[..., 3] == 0] = 0
    trim_edges(pixels, max(1, round(EDGE * width / visibility.shape[1])))
    trimmed = Image.fromarray(pixels, 'RGBA')
    canvas = Image.new('RGBA', (width, height), (*fill, 255) if fill else (0, 0, 0, 0))
    canvas.paste(trimmed, (0, 0), trimmed.getchannel('A'))
    bounds = trimmed.getchannel('A').getbbox()
    return canvas.crop(bounds) if bounds else canvas
