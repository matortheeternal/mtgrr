"""Layout facts read from a card's lines alone, without another network.

The detector already finds every line with its region, so much of a card's
layout shows in where its lines sit:

- A face symbol pushes the name right (Card Magician: x=64 without one, 120
  with one, on a 750 px wide card).
- A color indicator pushes the type line right (x=64 without, 102 with).
- The type line's height tells most templates apart: about 628 on normal and
  adventure cards, 556 or 624 on planeswalkers (tall or normal text box), 834
  on saga creatures, 925 on sagas and class cards, and 740 to 896 on tokens,
  whose names are centered. A token's name is centered and either sits off
  the margin or above a low type line: tall tokens have theirs where a normal
  card's is (624), and the Classic frame's long names start at 80 to 88.
- Planeswalker names sit higher (baseline 77 against 94; the Classic
  frames, Card Magician's and MSE's, set theirs at 80 to 83), which finds
  the ones with no loyalty to read, such as some back faces.
- A land with nothing but its name and type line (no cost, P/T or text) is
  laid out as a land, as the answer keys' LandStrategy picks them; one with
  its type line at the bottom is Card Magician's textless land template.
- Some regions only appear on some templates: loyalty on planeswalkers,
  chapter numbers on sagas, a second name in the text box on adventures, and
  "LEVEL" labels in the arrows at the left of a level-up card's bands.

Positions are in the detector's pixels (cards scaled to 750 px wide). Split,
aftermath and room cards have rotated text, which the detector does not read;
they must be recognized from the image before it runs.
"""
import re

WIDTH = 750

# Card Magician's template names, the neutral list the output uses.
TEMPLATES = {
    'main': 'magic/M15/Main', 'leveler': 'magic/M15/Main', 'token': 'magic/M15/Token',
    'walker': 'magic/M15/Walker', 'saga': 'magic/M15/Saga', 'sagaCreature': 'magic/M15/SagaCreature',
    'class': 'magic/M15/Class', 'adventure': 'magic/M15/Adventure', 'land': 'magic/M15/Main',
    'emblem': 'magic/M20/Emblem', 'archetypes': 'magic/M20/Archetypes', 'mechanic': 'magic/M20/Mechanic',
    'mechanicEmblem': 'magic/M20/MechanicEmblem', 'map': 'magic/Spotlight/Map',
}
TEXTLESS_LAND_TEMPLATE = 'magic/M15/Land'
LAND_TYPE = re.compile(r'\bland\b', re.I)
TOKEN_TYPE = re.compile(r'\btoken\b', re.I)
EMBLEM_TYPE = re.compile(r'^\s*emblem\b', re.I)
LEVEL_UP = re.compile(r'\blevel up\b', re.I)
LEVEL_RANGE = re.compile(r'^\d+\s*(?:-\s*\d+|\+)$')

FACE_SYMBOL_NAME_LEFT = (100, 140)  # names start at 64, or 120 after a face symbol;
                                   # MSE centers planeswalker names that have no cost
INDICATOR_TYPE_LEFT = 83        # type lines start at 64, or 102 after a color indicator
CENTERED = 12                   # a token's name is centered on the card
WALKER_NAME_BASELINE = 80       # planeswalker names sit higher (77, or 79 in MSE; Classic frames 81, M15 93 to 95)
TOKEN_TYPE_BASELINE = 680       # token type lines sit below a normal card's (628)
TOKEN_NAME_LEFT = 90            # ... and their names never start at the margin (108 or more)
LOW_TYPE_BASELINE = 880         # sagas and class cards have their type line at the bottom
TALL_WALKER_TYPE_BASELINE = 590  # a tall planeswalker text box starts higher
LEVEL_LABEL_RIGHT = 225         # level-up "LEVEL" labels end at 111 (156 in a wider margin)
# Card Magician's M20 helper cards and Spotlight maps, by their name's baseline
# (mixed-v3 train, as detected): archetypes 57; mechanics 164 to 201; mechanic
# emblems mostly 439 to 876; a map's centred name 83 to 84, where a centred M15
# double-faced name sits at 93 to 94.
ARCHETYPES_NAME_BASELINE = 70
MECHANIC_NAME_BASELINE = 300
MAP_NAME_BASELINE = 88
MAP_FAMILIES = {'main', 'token'}  # a map's centred name can make it look like a token


def first(lines):
    return min(lines, key=lambda line: line['baseline']) if lines else None


def family(regions, name, kind):
    """The card's template family: main, leveler, token, walker, saga,
    sagaCreature, class or adventure."""
    if regions.get('loyalty') or regions.get('loyaltyCost') or (name and name['baseline'] < WALKER_NAME_BASELINE):
        return 'walker'
    if regions.get('chapter'):
        return 'sagaCreature' if regions.get('pt') else 'saga'
    if kind and len(regions.get('name', [])) > 1 and any(
            line['baseline'] > kind['baseline'] for line in regions['name']):
        return 'adventure'
    if name and kind and (kind['baseline'] > TOKEN_TYPE_BASELINE or name['left'] > TOKEN_NAME_LEFT) and \
            abs((name['left'] + name['right']) / 2 - WIDTH / 2) < CENTERED:
        return 'token'
    if kind and kind['baseline'] > LOW_TYPE_BASELINE:
        return 'class' if regions.get('pre') else 'saga'
    if any(line['right'] < LEVEL_LABEL_RIGHT and line.get('text', '').strip().upper() == 'LEVEL'
           for line in regions.get('rules', [])):
        return 'leveler'
    if any(LEVEL_UP.search(line.get('text', '')) for line in regions.get('rules', [])) and any(
            line['right'] < LEVEL_LABEL_RIGHT and LEVEL_RANGE.match(line.get('text', '').strip())
            for line in regions.get('rules', [])):
        return 'leveler'  # the small LEVEL labels misread, but their ranges ("2-5", "6+") read
    return 'main'


def is_land(regions, kind):
    """A land with no cost, P/T or text: only a name and a Land type line.
    Rules text never follows flavor text, so a rules line below the first
    flavor line is flavor read as rules."""
    if not kind or any(regions.get(region) for region in ('cost', 'pt', 'pre', 'chapter', 'loyalty')):
        return False
    flavor = first(regions.get('flavor', []))
    if any(not flavor or line['baseline'] < flavor['baseline'] for line in regions.get('rules', [])):
        return False
    text = ' '.join(line.get('text', '') for line in regions['type'])
    return bool(LAND_TYPE.search(text)) and not TOKEN_TYPE.search(text)


def facts(lines):
    """Layout facts from a card's lines (dicts with region names and geometry
    in the detector's pixels)."""
    regions = {}
    for line in lines:
        regions.setdefault(line['region'], []).append(line)
    name, kind = first(regions.get('name', [])), first(regions.get('type', []))
    result = {'family': family(regions, name, kind)}
    if result['family'] in ('main', 'saga') and is_land(regions, kind):
        result['family'] = 'land'
    result['template'] = TEMPLATES[result['family']]
    # A tall token is told by its centred name alone, which a long name after
    # a face symbol also looks like (120 to 630); card_facts() settles it.
    result['tallToken'] = result['family'] == 'token' and kind['baseline'] <= TOKEN_TYPE_BASELINE
    if result['family'] == 'land' and kind['baseline'] > LOW_TYPE_BASELINE:
        result['template'] = TEXTLESS_LAND_TEMPLATE
    low, high = FACE_SYMBOL_NAME_LEFT
    result['faceSymbol'] = bool(name and result['family'] != 'token' and low < name['left'] < high)
    result['colorIndicator'] = bool(kind and kind['left'] > INDICATOR_TYPE_LEFT)
    if result['family'] == 'walker':
        result['tall'] = bool(kind and kind['baseline'] < TALL_WALKER_TYPE_BASELINE)
    result['nameBaseline'] = name['baseline'] if name else None
    result['nameCentred'] = bool(name and abs((name['left'] + name['right']) / 2 - WIDTH / 2) < CENTERED)
    result['typed'] = bool(kind)
    result['emblemType'] = bool(kind and EMBLEM_TYPE.match(' '.join(line.get('text', '') for line in regions['type'])))
    return result


def card_magician_family(line_facts, visual):
    """Card Magician's M20 helper templates (emblem, archetypes, mechanic,
    mechanic emblem) and Spotlight map, which the families above don't tell
    apart; None for any other card."""
    baseline = line_facts.get('nameBaseline')
    if visual['renderer'] != 'card-magician' or baseline is None:
        return None
    if line_facts['family'] in MAP_FAMILIES and visual.get('face') not in (None, 'none') and line_facts['nameCentred'] \
            and baseline < MAP_NAME_BASELINE:
        return 'map'
    if visual.get('frame') != 'M20':
        return None
    if line_facts['typed']:
        return 'emblem' if line_facts['emblemType'] else None
    if baseline < ARCHETYPES_NAME_BASELINE:
        return 'archetypes'
    return 'mechanic' if baseline < MECHANIC_NAME_BASELINE else 'mechanicEmblem'


# The answer-key layout of each family, when no face symbol makes it a
# double-faced card's.
FAMILY_LAYOUTS = {
    'main': 'main', 'leveler': 'leveler', 'token': 'token', 'walker': 'walker', 'saga': 'saga',
    'sagaCreature': 'saga', 'class': 'class', 'adventure': 'adventure', 'land': 'land',
    'emblem': 'emblem', 'archetypes': 'archetypes', 'mechanic': 'reminder', 'mechanicEmblem': 'reminder',
    'map': 'main',
}
ROTATED_TEMPLATES = {'split': 'magic/M15/Split', 'aftermath': 'magic/M15/Aftermath', 'room': 'magic/M15/Room'}
BATTLE_TEMPLATE = 'magic/M15/Battle'
# The renderer's own template for a family, where it differs from Card
# Magician's: text masks and assembly settings are kept by it.
SOURCE_TEMPLATES = {
    'mse': {'walker': 'mse/m15-mainframe-planeswalker', 'saga': 'mse/m15-saga', 'sagaCreature': 'mse/m15-saga',
            'adventure': 'mse/m15-adventure', 'token': 'mse/m15-mainframe-tokens', None: 'mse/m15-altered',
            'battle': 'mse/m15-mainframe-battles', 'split': 'mse/m15-split-fusable', 'aftermath': 'mse/m15-aftermath'},
    'card-conjurer': {None: 'cc/m15Regular'},
}
FACE_LAYOUTS = {'day': 'transform', 'night': 'transform', 'modal_front': 'modal', 'modal_back': 'modal',
                'back_triangle': 'transform', 'battle': 'transform'}
BATTLE_FACE_NAME_LEFT = 172  # a turned battle's name starts at 144, or 200 after a transforming battle's symbol
# Card Magician's templates in its other frame styles, by the M15 template's
# last part. The pipeline works with the M15 names (assembly and art are kept
# by them) and names the frame only in its output: framed_template().
FRAME_TEMPLATES = {'Classic': {'Main', 'Saga', 'Split', 'Token', 'Walker'}, 'M20': {'Token'}}
# Templates that draw a watermark (Card Magician's M15 Main only).
WATERMARK_TEMPLATES = {'magic/M15/Main'}
COLORS = 'WUBRG'
# The visual model's frame colors (visual/extract.py FRAME_COLORS), as Card
# Magician's color override: the colors shown, h for hybrid, m for a gold
# frame that shows no two colors, l for a land's frame, a for an artifact's;
# c for a colorless frame that is none of these.
FRAME_FLAGS = ('h', 'm', 'l', 'a')


def frame_color(flags):
    """A frame's colors as Card Magician's color override, from the visual
    model's yes/no per color, gold, hybrid, land and artifact."""
    if flags is None:
        return None
    colors = ''.join(color.lower() for color, shown in zip(COLORS, flags) if shown)
    gold, hybrid, land, artifact = flags[len(COLORS):]
    marks = [hybrid and len(colors) == 2, gold and len(colors) != 2 and not hybrid, land, artifact]
    return colors + ''.join(flag for flag, on in zip(FRAME_FLAGS, marks) if on) or 'c'



def framed_template(template, frame):
    """A template's name in the frame style the visual model saw (M15,
    Classic or M20), where Card Magician has that template in it."""
    name = template.rsplit('/', 1)[-1]
    if template.startswith('magic/M15/') and name in FRAME_TEMPLATES.get(frame, ()):
        return f'magic/{frame}/{name}'
    return template


def battle_face(lines):
    """Whether a battle read turned shows the symbol of a battle that
    transforms, which pushes its name right."""
    name = first([line for line in lines if line['region'] == 'name'])
    return bool(name and name['left'] > BATTLE_FACE_NAME_LEFT)


def card_facts(line_facts, visual):
    """A card's layout, template, rarity and color indicator, from the facts its
    lines give (facts()) and what the visual model saw (visual/predict.py):
    {renderer, layout ('normal' or a rotated layout), rarity, indicator (a
    yes/no per WUBRG color), face, frame}."""
    rotated = visual['layout'] in ROTATED_TEMPLATES
    if rotated:
        layout, template = visual['layout'], ROTATED_TEMPLATES[visual['layout']]
    elif visual['layout'] == 'battle':  # a landscape card; its text reads across
        layout, template = 'battle', BATTLE_TEMPLATE
    else:
        special = card_magician_family(line_facts, visual)
        if special:
            line_facts = {**line_facts, 'family': special, 'template': TEMPLATES[special], 'tallToken': False}
        elif line_facts.get('tallToken') and visual.get('face') not in (None, 'none'):
            # No token in val has a face symbol; double-faced cards' long names do look centred.
            line_facts = {**line_facts, 'family': 'main', 'template': TEMPLATES['main']}
        elif visual.get('frame') == 'M20' and line_facts['family'] == 'main':
            # The M20 frame draws tokens only; a short token name can sit at the margin.
            line_facts = {**line_facts, 'family': 'token', 'template': TEMPLATES['token']}
        template = line_facts['template']
        layout = FACE_LAYOUTS.get(visual.get('face'), FAMILY_LAYOUTS[line_facts['family']])
    colors = [color for color, shown in zip(COLORS, visual.get('indicator') or []) if shown]
    renderer_templates = SOURCE_TEMPLATES.get(visual['renderer'], {})
    if rotated or layout == 'battle':  # by layout: the families are of upright text
        source = renderer_templates.get(layout, template)
    else:
        source = renderer_templates.get(line_facts['family'], renderer_templates.get(None, template))
    watermark = visual.get('watermark') if template in WATERMARK_TEMPLATES and not rotated else None
    return {'renderer': visual['renderer'], 'layout': layout, 'template': template, 'frame': visual.get('frame'),
            'sourceTemplate': source,
            'faceSymbol': visual.get('face') if visual.get('face') not in (None, 'none') else None,
            'rarity': visual.get('rarity'), 'rarityConfidence': visual.get('rarityConfidence'),
            'colorIndicator': colors or None,
            'watermark': watermark if watermark != 'none' else None,
            'frameColor': frame_color(visual.get('frameColor'))
            if visual['renderer'] == 'card-magician' and not rotated and not visual.get('clear') else None}
