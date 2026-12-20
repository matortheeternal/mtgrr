"""Assembly: turns one card image's read lines into answer-key fields.

A deliberately simple first version, built to find out where card structure
is actually hard. It uses only what the line detector gives for each line
(baseline, left, right, em and region) plus the recognizer's text, and the
template (from the template classifier, once it exists).

- Paragraphs: a wrapped line sits about 0.95-0.97 em below the one before it;
  a new paragraph starts at least 1.27 em below (measured on cm-m15-v2 val).
  The break is set between the two, at 1.15 em.
- Lines on the same baseline (a class level's cost and "Level 2") are read
  left to right as one line, with a space where there is a gap.
- A leveler's bands each have a LEVEL label with its range ("1-3") in an
  arrow at the left, their text in the middle and a P/T box at the right.
  Each band is read as "LEVEL 1-3", its P/T and its text, as answer keys write
  it; the lines above the first band are the card's own text. The LEVEL
  label is set small, and the reader often misreads it ("LVEL", "veLl", or
  pieces of it in other regions); on a card with "Level up" whose labels are
  not read, the ranges at the left ("2-5", "6+") anchor the bands, and what
  sits just above a range left of the band text is its label. A band's P/T
  is the one read as a P/T where the detector also found a stray piece of it.
- A wrap is a space, except at hyphens, opening parentheses and some dashes.
- A second name starts a part where the template has one (an adventure's
  page), and that part takes the lines below its name and left of the main
  text column, or right of it in a reversed frame, which puts the page on the
  right (8 of 118 Card Magician adventures in mixed-v3 val).
- Planeswalker loyalty costs go in front of the paragraph beside them, with
  a hyphen in a cost read as the minus sign printed cards use. The Classic
  frame sets no extra space between abilities; where a card has fewer
  paragraphs than cost badges, a line that ends short ends a paragraph, as
  in flavor text.
- Saga chapters follow the chapter badges beside them: badges stacked
  together number one chapter ("I, II"), and a chapter's text runs to the
  widest gap before the next. Without badges, each paragraph is a chapter,
  numbered in order.
- The reminder above a saga's or class's text (the "pre" region) is the
  card's own preText only when it differs from the one the template writes
  itself; sagas' name their last chapter. The M20 Mechanic template's
  subtitle is always the card's own.
- A saga creature's text below its type line is its postText.
- A name never holds mana symbols: from the first one on, a name line is
  the mana cost run into it (Card Conjurer sets long names that close).
- A name or type line is one run of text: a speck beside it, narrower than
  STRAY_EM and further from the rest of its line than STRAY_GAP_EM, is frame
  or art read as a letter (a textured name bar), and is dropped. In val, no
  name or type line is ever split this way.
- Split and room cards are read upright (pipeline/read.py turns them): two
  halves side by side, each starting with its name. The half on the right
  is "top" (Card Magician's top half, which turning the card clockwise puts
  on the right; MSE names it first too), the one on the left "bottom". A
  line across both halves (a room's reminder) is in neither. An aftermath
  card's halves are read in two views, the top half upright and the bottom
  half turned.
- A battle's defense is its own region; MSE draws it in the loyalty box.
- Card Magician drew apostrophes straight (') until it set them curly in
  December 2026, and the reader has only seen curly ones: it reads a straight
  one as ’' or as ’ with a space before it ("can ’t"). Both are mended, as
  neither occurs in val's lines or in any key.
- Flavor text keeps the line breaks of a poem or dialogue: a line that
  ends with room for the next one's first word was broken by hand. With
  wraps glued as in rules text ("flame-" | "nados"), that mends 26 of the 47
  Card Magician flavor texts in mixed-v3 val that assembled wrong from their
  labelled lines, and changes none that were right.
- Flavor text always follows the rules text in its column: where the
  detector's regions disagree (a flavor-only card's last line read as rules,
  a line in the middle of the flavor), the text column is split once, where
  the fewest lines change region, and never inside a reminder's
  parentheses (its italic last line read as flavor). On mixed-v3 val no labelled card has a rules
  line below flavor in its column (adventures have two columns), and the
  split mends 8 cards' found lines and harms none.
- Rarity (rarity()) is the footer's printed letter where there is one: a
  line of its own, or else a rarity letter at the start or end of the
  collector number, as Card Conjurer and MSE set it ("U 92/190", "028/043R").
  Without a letter, a token's rarity is token and a basic land's land, as
  the answer keys have them. Only then does it come from the set symbol, whose colour thin
  symbols hide; that guess is uncertain below SYMBOL_SURE (on mixed-v3 val,
  vis-3 is wrong on 3 of the 97.6% of cards it is that sure of, and on 51
  of the rest).
"""
import re

BREAK_EM = 1.15
SAME_ROW_EM = 0.5
GAP_EM = 0.15  # a gap wider than this between lines on one baseline is a space
STRAY_EM, STRAY_GAP_EM = 1.5, 0.6
SINGLE_LINE_REGIONS = ('name', 'type')
APOSTROPHES = [(re.compile(r"’'|'’"), '’'), (re.compile(r"(?<=[A-Za-z]) ’(?=(?:s|t|d|m|ll|re|ve)\b)"), '’')]
# Badges of one chapter ("I, II") are closer than this, in badge heights. The
# renderers space them differently: Card Magician's badges of one chapter are
# 0.06 apart and of separate chapters 0.12 or more; MSE's are 0.18 apart and
# separate chapters' 1.06 or more.
STACKED_BADGES = {'mse': 0.5}
STACKED_BADGES_DEFAULT = 0.09
CHAPTERS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
# A leveler's LEVEL labels end left of LEVEL_LABEL_RIGHT, and its band P/T
# boxes start right of LEVEL_PT_LEFT (detector pixels, cards 750 wide; Card
# Magician's labels end at 111, or 156 in a wider margin, band text starts at
# 166 or 210 and P/T boxes at 595 to 612). A range ends at most a label
# height right of its label.
LEVEL_LABEL_RIGHT = 225
LEVEL_PT_LEFT = 560
LEVEL_RANGE_EM = 3  # a range sits within this many label heights below its LEVEL
LEVEL_BAND_EM = 7   # a band is about this many label heights tall
LEVEL_RANGE = re.compile(r'^\d+\s*(?:-\s*\d+|\+)$')
LEVEL_UP = re.compile(r'\blevel up\b', re.I)
LABEL_ABOVE_EM = 1.5  # a label sits within this many range heights above its range
STATS = re.compile(r'^[\d*X+-]+/[\d*X+-]+$')

# The part a template's second name starts.
SUBPARTS = {'magic/M15/Adventure': 'adventure', 'mse/m15-adventure': 'adventure'}
BATTLES = {'magic/M15/Battle', 'mse/m15-mainframe-battles'}
SAGAS = {'magic/M15/Saga', 'magic/M15/SagaCreature', 'mse/m15-saga'}
CLASSES = {'magic/M15/Class'}
SUBTITLED = {'magic/M20/Mechanic'}  # its "pre" region is a subtitle the template never writes
POST_TEXT_TEMPLATES = {'magic/M15/SagaCreature'}
CLASS_PRE_TEXT = '(Gain the next level as a sorcery to add its ability.)'
# Typography that does not make a reminder the card's own.
FOLD = [(r'[“”„‟″]', '"'), (r'[‘’‚′]', "'"), (r'[—–−]', '-'), (r'…', '...'), (r'\s+', ' ')]
FIELD_REGIONS = {'name': 'name', 'cost': 'manaCost', 'type': 'typeLine'}
# The footer's rarity letters and the answer-key rarity each stands for.
RARITY_LETTERS = {'C': 'common', 'U': 'uncommon', 'R': 'rare', 'M': 'mythic', 'S': 'special', 'T': 'token',
                  'L': 'land', 'H': 'helper', 'E': 'emblem', 'A': 'ad'}
# A rarity letter run into the collector number, beside a digit, star or
# space. Only the letters printed cards use there: "A" also starts numbers.
NUMBER_RARITY = re.compile(r'^([CURMSLT])(?=[ \d★])|(?<=[\d★ ])([CURMSLT])$')
SYMBOL_SURE = 0.9
BASIC = re.compile(r'\bbasic\b', re.I)
# Card Magician's Classic templates print "Illus." before the artist's name.
CREDIT_LABEL = re.compile(r'^Illus\.\s*')
CREDIT_LABEL_TEMPLATES = 'magic/Classic/'
CREDIT_GAP_EM = 3  # a wider gap on a credit's row starts the other half's credit
FLAVOR_ROOM = 1.5  # mixed-v3 val, labelled lines: 1.0 breaks 25 right lines, 1.5 to 2 none
TYPE_DASH_EM = 3  # type pieces this far apart on one row are supertypes and subtypes
HALF_MARGIN_EM = 0.5  # the right half starts this far left of its name
FLAVOR_COLUMN_EM = 0.5  # text this far left of the flavor's left edge is in another column


def by_position(lines):
    return sorted(lines, key=lambda line: (line['baseline'], line['left']))


def rows(lines):
    """Lines in reading order, with lines on the same baseline joined left to right."""
    result = []
    for line in by_position(lines):
        last = result[-1] if result else None
        if last and abs(line['baseline'] - last[0]['baseline']) < SAME_ROW_EM * min(line['em'], last[0]['em']):
            last.append(line)
        else:
            result.append([line])
    return [{
        'baseline': row[0]['baseline'], 'em': max(line['em'] for line in row),
        'left': min(line['left'] for line in row), 'right': max(line['right'] for line in row),
        'text': row_text(row),
    } for row in result]


def row_text(row):
    """Lines on one baseline, left to right, with a space where there is a gap."""
    text, last = '', None
    for line in sorted(row, key=lambda line: line['left']):
        if not line['text']:
            continue
        if last is not None and line['left'] - last['right'] > GAP_EM * min(line['em'], last['em']):
            text += ' '
        text += line['text']
        last = line
    return text


def paragraphs(lines):
    """Rows grouped into paragraphs wherever the baseline steps down by more
    than BREAK_EM. The em is the smaller of the two lines', as the detector
    sometimes overestimates one line's size by several percent, and a
    paragraph can be set smaller than the next."""
    groups = []
    for row in rows(lines):
        last = groups[-1][-1] if groups else None
        if last and row['baseline'] - last['baseline'] < BREAK_EM * min(row['em'], last['em']):
            groups[-1].append(row)
        else:
            groups.append([row])
    return groups


def glue(before, after):
    """What a wrap stands for between two lines of a paragraph: a space,
    except after an opening parenthesis or a dash attached to a word
    ("non-" | "Human", "Ward—" | "mill"), inside a negative number
    ("gets -" | "X/-X"), or before a dash run into the next word ("Ward" |
    "—Discard"). These match the answer keys of cm-m15-v2 train nearly every
    time (.ai/assembly/wraps.py)."""
    if before.endswith('(') or re.search(r'\S[-—]$', before):
        return ''
    if re.search(r'\s-$', before) and re.match(r'[\dX]', after):
        return ''
    if re.match(r'—\S', after):
        return ''
    return ' '


def join(paragraph):
    """A paragraph's rows as one line."""
    text = ''
    for row in paragraph:
        if row['text']:
            text = text + glue(text, row['text']) + row['text'] if text else row['text']
    return text


def loyalty_cost(lines):
    """'+1 :' -> '+1:'; a zero cost is read as two lines, '0' and ':'. A
    minus cost may be drawn with a minus sign (Card Magician, printed cards)
    or a hyphen (MSE); both become the minus sign. Only cost badges are
    normalized: a hyphen in rules text stays as read."""
    text = re.sub(r'\s+', '', ''.join(line['text'] for line in sorted(lines, key=lambda line: line['left'])))
    text = re.sub(r'^[-–]', '−', text)
    return text if text.endswith(':') else text + ':'


def short_line_paragraphs(groups, right):
    """Paragraphs split again after every row that ends short (ended_short)."""
    result = []
    for group in groups:
        result.append([group[0]])
        for row in group[1:]:
            if ended_short(result[-1][-1], row, right):
                result.append([row])
            else:
                result[-1].append(row)
    return result


def walker_text(rules, costs):
    groups = paragraphs(rules)
    if len(groups) < len(rows(costs)):  # the Classic frame sets no space between abilities
        groups = short_line_paragraphs(groups, max(line['right'] for line in rules))
    prefixes = [''] * len(groups)
    for badge in rows(costs):
        middle = badge['baseline'] - badge['em'] / 2
        def distance(group):
            top, bottom = group[0]['baseline'] - group[0]['em'], group[-1]['baseline']
            return 0 if top <= middle <= bottom else min(abs(middle - top), abs(middle - bottom))
        if groups:
            best = min(range(len(groups)), key=lambda index: distance(groups[index]))
            same_row = [line for line in costs if abs(line['baseline'] - badge['baseline']) < SAME_ROW_EM * line['em']]
            prefixes[best] = loyalty_cost(same_row) + ' '
    return '\n'.join(prefix + join(group) for prefix, group in zip(prefixes, groups))


def renderer(template):
    return (template or '').split('/')[0]


def badge_groups(badges, template=None):
    """Chapter badges, top to bottom, with badges stacked beside one chapter
    ("I, II") in one group."""
    stacked = STACKED_BADGES.get(renderer(template), STACKED_BADGES_DEFAULT)
    groups = []
    for badge in by_position(badges):
        last = groups[-1][-1] if groups else None
        if last and badge['baseline'] - badge['em'] - last['baseline'] < stacked * badge['em']:
            groups[-1].append(badge)
        else:
            groups.append([badge])
    return groups


def saga_text(rules, badges, template=None):
    """Chapters: each badge group goes with the paragraph nearest its middle,
    and a chapter's further paragraphs run to the widest gap before the next
    chapter's. A badge whose paragraph a nearer badge has taken has no text
    ("III —"). Without badges, every paragraph is a chapter, numbered in
    order. Text from a '---' line on (a saga creature's) follows the chapters."""
    groups = paragraphs(rules)
    cut = next((index for index, group in enumerate(groups) if join(group).strip() == '---'), len(groups))
    chapters, rest = groups[:cut], [join(group) for group in groups[cut:]]
    if not badges:
        numbered = [f'{CHAPTERS[min(index, len(CHAPTERS) - 1)]} — {join(group)}' for index, group in enumerate(chapters)]
        return '\n'.join(numbered + rest)

    def distance(middle, group):
        top, bottom = group[0]['baseline'] - group[0]['em'], group[-1]['baseline']
        return 0 if top <= middle <= bottom else min(abs(middle - top), abs(middle - bottom))

    marks = []  # [middle, numerals, anchor paragraph or None]
    for stack in badge_groups(badges, template):
        middle = (stack[0]['baseline'] - stack[0]['em'] + stack[-1]['baseline']) / 2
        numerals = ', '.join(badge['text'] for badge in stack)
        anchor = min(range(len(chapters)), key=lambda index: distance(middle, chapters[index]), default=None)
        marks.append([middle, numerals, anchor])
    for mark in marks:  # a paragraph goes with the nearest of the badges that chose it
        rivals = [other for other in marks if other[2] == mark[2]]
        if mark[2] is not None and min(rivals, key=lambda other: distance(other[0], chapters[mark[2]])) is not mark:
            mark[2] = None
    anchored = sorted((mark for mark in marks if mark[2] is not None), key=lambda mark: mark[2])
    starts = {}
    for index, mark in enumerate(anchored):
        if index == 0:
            starts[mark[2]] = 0
            continue
        previous = anchored[index - 1][2]
        gaps = {start: chapters[start][0]['baseline'] - chapters[start - 1][-1]['baseline'] for start in range(previous + 1, mark[2] + 1)}
        starts[mark[2]] = max(gaps, key=gaps.get)
    ends = sorted(starts.values())[1:] + [len(chapters)]
    spans = dict(zip(sorted(starts.values()), ends))
    lines = []
    for middle, numerals, anchor in sorted(marks, key=lambda mark: mark[0]):
        if anchor is None:
            lines.append(f'{numerals} — ')
            continue
        start = starts[anchor]
        texts = [join(group) for group in chapters[start:spans[start]]]
        lines.append(f'{numerals} — {texts[0]}')
        lines.extend(texts[1:])
    return '\n'.join(lines + rest)


def level_labels(lines):
    """A leveler's labels as (marker, range lines) pairs, top to bottom, where
    the marker is the LEVEL line or, where the reader missed every LEVEL, a
    stand-in at the top of what sits above the range; [] for other cards."""
    markers = by_position(line for line in lines if line['region'] == 'rules'
                          and line['right'] < LEVEL_LABEL_RIGHT and line['text'].strip().upper() == 'LEVEL')
    if markers:
        labels = []
        for index, marker in enumerate(markers):
            end = markers[index + 1]['baseline'] if index + 1 < len(markers) else float('inf')
            ranges = [line for line in lines if line['region'] == 'rules' and line is not marker
                      and line['right'] <= marker['right'] + marker['em'] and marker['baseline'] < line['baseline'] < end
                      and line['baseline'] - marker['baseline'] < LEVEL_RANGE_EM * marker['em']]
            labels.append((marker, by_position(ranges)))
        return labels
    if not any(line['region'] == 'rules' and LEVEL_UP.search(line['text']) for line in lines):
        return []
    labels = []
    for found in by_position(line for line in lines if line['right'] < LEVEL_LABEL_RIGHT
                             and line['region'] not in FIELD_REGIONS and LEVEL_RANGE.match(line['text'].strip())):
        above = [line for line in lines if line is not found and line['right'] < LEVEL_LABEL_RIGHT
                 and line['region'] not in FIELD_REGIONS
                 and 0 < found['baseline'] - line['baseline'] < LABEL_ABOVE_EM * found['em']]
        top = min([line['baseline'] for line in above], default=found['baseline'] - found['em'])
        labels.append(({'baseline': top, 'em': found['em'] / 2, 'pieces': above}, [found]))
    return labels


def level_bands(lines):
    """A leveler's bands as (label lines, band lines), and the lines above
    them, or None when the card has no level labels."""
    labels = level_labels(lines)
    if not labels:
        return None
    centers = [(marker['baseline'] + (ranges[-1]['baseline'] if ranges else marker['baseline'])) / 2
               for marker, ranges in labels]
    gaps = sorted(b - a for a, b in zip(centers, centers[1:]))
    half = gaps[len(gaps) // 2] / 2 if gaps else LEVEL_BAND_EM * labels[0][0]['em'] / 2
    taken = {id(marker) for marker, _ in labels} | {id(line) for _, ranges in labels for line in ranges} \
        | {id(piece) for marker, _ in labels for piece in marker.get('pieces', [])}
    above, bands = [], [[] for _ in labels]
    for line in lines:
        if id(line) in taken or line['region'] not in ('rules', 'pt'):
            continue
        if line['baseline'] < centers[0] - half:
            above.append(line)
        else:
            bands[min(range(len(centers)), key=lambda index: abs(centers[index] - line['baseline']))].append(line)
    return list(zip(labels, bands)), above


def leveler_text(bands, above):
    texts = [join(group) for group in paragraphs([line for line in above if line['region'] == 'rules'])]
    for (marker, ranges), band in bands:
        texts.append('LEVEL ' + ''.join(line['text'].strip() for line in ranges))
        pt = [line for line in band if line['left'] > LEVEL_PT_LEFT]
        stats = [line for line in pt if STATS.match(line['text'].strip())]
        texts.append(''.join(line['text'].strip() for line in by_position(stats if len(stats) == 1 else pt)))
        texts.extend(join(group) for group in paragraphs([line for line in band if line['left'] <= LEVEL_PT_LEFT]))
    return '\n'.join(text for text in texts if text)


def text_of(lines, template):
    rules = [line for line in lines if line['region'] == 'rules']
    costs = [line for line in lines if line['region'] == 'loyaltyCost']
    badges = [line for line in lines if line['region'] == 'chapter']
    if costs:
        return walker_text(rules, costs)
    if template in SAGAS or badges:
        return saga_text(rules, badges, template)
    return '\n'.join(join(group) for group in paragraphs(rules))


def flavor_of(lines):
    """Flavor text has no extra space between paragraphs. A new one starts
    with an attribution, or after a line that ends short of the text column's
    right edge by more than FLAVOR_ROOM times the next line's first word (a
    poem, a line of dialogue); a wrap is glued as in rules text."""
    flavor = [line for line in lines if line['region'] == 'flavor']
    right = max((line['right'] for line in lines if line['region'] in ('rules', 'flavor')), default=0)
    result, last = [], None
    for row in rows(flavor):
        if result and not row['text'].startswith(('—', '-')) and not ended_short(last, row, right):
            result[-1] += glue(result[-1], row['text']) + row['text']
        else:
            result.append(row['text'])
        last = row
    return '\n'.join(result) or None


def ended_short(row, after, right):
    """Whether a row ends with room in the column for the next row's first
    word, by its own width per character."""
    width = (row['right'] - row['left']) / max(len(row['text']), 1)
    word = len(after['text'].split(' ')[0]) + 1
    return right - row['right'] > FLAVOR_ROOM * word * width


def flavor_split(lines):
    """The lines with the text column's rules and flavor regions set by one
    split, above which every line is rules and below it flavor, placed where
    the fewest lines change region (of equals, the widest gap). The column is the text at or right of
    the flavor's left edge (an adventure's page is left of it)."""
    flavor = [line for line in lines if line['region'] == 'flavor']
    if not flavor:
        return lines
    left = min(line['left'] for line in flavor)
    column = by_position(line for line in lines if line['region'] in ('rules', 'flavor')
                         and line['left'] >= left - FLAVOR_COLUMN_EM * line['em'])
    costs = [sum(line['region'] == 'flavor' for line in column[:cut]) + sum(line['region'] == 'rules' for line in column[cut:])
             for cut in range(len(column) + 1)]
    def gap(cut):  # ties go to the widest gap, where the flavor bar sits
        return column[cut]['baseline'] - column[cut - 1]['baseline'] if 0 < cut < len(column) else 0
    cut = max((cut for cut, cost in enumerate(costs) if cost == min(costs)), key=gap)
    def open_reminder(cut):  # rules text above the split with a parenthesis left open
        text = ''.join(line['text'] for line in column[:cut])
        return text.count('(') > text.count(')')
    while cut < len(column) and open_reminder(cut):
        cut += 1  # italic reminder text read as flavor goes on to its ")"
    regions = {id(line): 'rules' if index < cut else 'flavor' for index, line in enumerate(column)}
    return [{**line, 'region': regions.get(id(line), line['region'])} for line in lines]


def type_line(found):
    """Type pieces joined with spaces, or with a dash across a wide gap on one
    row: MSE's textless lands print the supertypes and subtypes apart, at
    either end of the type bar, with no dash between them."""
    text, last = '', None
    for line in found:
        if not line['text']:
            continue
        if last is not None:
            apart = (abs(line['baseline'] - last['baseline']) < SAME_ROW_EM * min(line['em'], last['em'])
                     and line['left'] - last['right'] > TYPE_DASH_EM * min(line['em'], last['em']))
            dashed = re.search(r'[—-]\s*$', text) or re.match(r'\s*[—-]', line['text'])
            text += ' — ' if apart and not dashed else ' '
        text += line['text']
        last = line
    return text


def fields_of(lines, template, with_stats=True):
    lines = flavor_split(lines)
    fields = {}
    for region, field in FIELD_REGIONS.items():
        found = by_position([line for line in lines if line['region'] == region])
        if region == 'type':
            fields[field] = type_line(found) or None
            continue
        joiner = '' if region == 'cost' else ' '
        fields[field] = joiner.join(line['text'] for line in found) or None
    split_name_cost(fields)
    levels = level_bands(lines)
    if levels:
        fields['rulesText'] = leveler_text(*levels) or None
        banded = {id(line) for _, band in levels[0] for line in band}
        stats = [line for line in lines if id(line) not in banded]
    else:
        fields['rulesText'] = text_of(lines, template) or None
        stats = lines
    fields['flavorText'] = flavor_of(lines)
    if with_stats:
        pt = ' '.join(line['text'] for line in by_position(line for line in stats if line['region'] == 'pt'))
        power, _, toughness = pt.partition('/')
        fields['power'], fields['toughness'] = power.strip() or None, toughness.strip() or None
        fields['loyalty'] = ' '.join(line['text'] for line in lines if line['region'] == 'loyalty') or None
        fields['defense'] = ' '.join(line['text'] for line in lines if line['region'] == 'defense') or None
        if template in BATTLES and not fields['defense']:
            fields['defense'], fields['loyalty'] = fields['loyalty'], None
    else:
        fields.update(power=None, toughness=None, loyalty=None, defense=None)
    return fields


def split_name_cost(fields):
    """Moves a mana cost read as part of the name to manaCost."""
    name = fields.get('name') or ''
    start = name.find('{')
    if start < 0:
        return
    cost = re.sub(r'\s+', '', name[start:])
    fields['name'] = name[:start].strip() or None
    fields['manaCost'] = fields.get('manaCost') or cost


def printed_rarity(lines):
    """(rarity, 'footer' or 'number') from the footer's letter, or (None, None)."""
    for line in lines:
        if line['region'] == 'rarity' and line['text'].strip() in RARITY_LETTERS:
            return RARITY_LETTERS[line['text'].strip()], 'footer'
    for line in sorted((line for line in lines if line['region'] == 'number'), key=lambda line: line['baseline']):
        match = NUMBER_RARITY.search(line['text'].strip())
        if match:
            return RARITY_LETTERS[match.group(1) or match.group(2)], 'number'
    return None, None


def illustrator(lines, template):
    """The artist's name from the footer's first credit, without the label a
    template prints before it; None when no credit was found. A split card's
    halves each print the credit, side by side on one row."""
    credits = by_position(line for line in lines if line['region'] == 'illustrator')
    if not credits:
        return None
    top = credits[0]
    row = sorted((line for line in credits if abs(line['baseline'] - top['baseline']) < SAME_ROW_EM * min(line['em'], top['em'])),
                 key=lambda line: line['left'])
    credit = row[:1]
    for line in row[1:]:
        if line['left'] - credit[-1]['right'] > CREDIT_GAP_EM * min(line['em'], credit[-1]['em']):
            break
        credit.append(line)
    text = row_text(credit)
    if template.startswith(CREDIT_LABEL_TEMPLATES):
        text = CREDIT_LABEL.sub('', text)
    return text.strip() or None


def rarity(lines, symbol=None, confidence=None, layout=None, type_line=None):
    """{'rarity', 'from' ('footer', 'number', 'layout' or 'symbol'),
    'uncertain'}: the printed letter; else token for a token and land for a
    basic land (the keys' convention: all 372 tokens and 225 basic lands in
    mixed-v3 val, whose Classic footers print no letter); else the set
    symbol's rarity (the visual model's, with its confidence, if it gave one)."""
    found, source = printed_rarity(lines)
    if found:
        return {'rarity': found, 'from': source, 'uncertain': False}
    if layout == 'token':
        return {'rarity': 'token', 'from': 'layout', 'uncertain': False}
    if layout == 'land' and BASIC.search(type_line or ''):
        return {'rarity': 'land', 'from': 'layout', 'uncertain': False}
    return {'rarity': symbol, 'from': 'symbol' if symbol else None,
            'uncertain': symbol is not None and confidence is not None and confidence < SYMBOL_SURE}


def split_parts(lines, template):
    """{'': main lines, part: its lines} for a template with a second name."""
    part = SUBPARTS.get(template)
    names = by_position(line for line in lines if line['region'] == 'name')
    if not part or len(names) < 2:
        return {'': lines}
    sub = names[1]
    text = [line for line in lines if line['region'] in ('rules', 'flavor')]
    # The main text column: text lines that do not overlap the part's name. A
    # reversed frame (Card Magician's frame option) has the page on the right,
    # and the main column ends left of the part's name.
    main_right = max((line['right'] for line in text if line['right'] <= sub['left']), default=None)
    main_left = min((line['left'] for line in text if line['left'] >= sub['right']), default=float('inf'))
    def in_part(line):
        beside = line['left'] > main_right if main_right is not None else line['left'] < main_left
        return (line['region'] not in ('pt', 'loyalty') and beside
                and line['baseline'] > sub['baseline'] - SAME_ROW_EM * sub['em'])
    return {'': [line for line in lines if not in_part(line)], part: [line for line in lines if in_part(line)]}


def fold(text):
    for pattern, replacement in FOLD:
        text = re.sub(pattern, replacement, text)
    return text.strip()


def saga_pre_text(lines):
    """The reminder Card Magician writes on a saga: it names the last chapter,
    from the badges, or by count when there are none."""
    badges = [line['text'] for line in lines if line['region'] == 'chapter' and line['text'] in CHAPTERS]
    if badges:
        last = max(badges, key=CHAPTERS.index)
    else:
        count = len(paragraphs([line for line in lines if line['region'] == 'rules']))
        last = CHAPTERS[min(max(count, 1), len(CHAPTERS)) - 1]
    return ('(As this Saga enters and after your draw step, add a lore counter. '
            f'Sacrifice after {last}.)')


def pre_text(pre, lines, template):
    """The card's own reminder, or None when it is the template's."""
    if template in SAGAS:
        standard = saga_pre_text(lines)
    elif template in CLASSES:
        standard = CLASS_PRE_TEXT
    elif template in SUBTITLED:
        standard = ''
    else:
        return None
    text = '\n'.join(join(group) for group in paragraphs(pre))
    return None if not text or fold(text) == fold(standard) else text


def post_text_split(lines, template):
    """(rules lines below a saga creature's type line, the other lines)."""
    types = [line['baseline'] for line in lines if line['region'] == 'type']
    if template not in POST_TEXT_TEMPLATES or not types:
        return [], lines
    below = max(types)
    post = [line for line in lines if line['region'] == 'rules' and line['baseline'] > below]
    return post, [line for line in lines if not (line['region'] == 'rules' and line['baseline'] > below)]


def mend(text):
    """A line's text with straight apostrophes misread (APOSTROPHES) mended."""
    for pattern, replacement in APOSTROPHES:
        text = pattern.sub(replacement, text)
    return text


def is_stray(line, lines):
    """A narrow piece of a name or type line well apart from the rest of it."""
    if line['region'] not in SINGLE_LINE_REGIONS or line['right'] - line['left'] >= STRAY_EM * line['em']:
        return False
    row = [other for other in lines if other is not line and other['region'] == line['region']
           and abs(other['baseline'] - line['baseline']) < SAME_ROW_EM * min(other['em'], line['em'])]
    if not any(other['right'] - other['left'] >= STRAY_EM * other['em'] for other in row):
        return False  # nothing wider to be the line itself
    gap = min(max(other['left'] - line['right'], line['left'] - other['right']) for other in row)
    return gap > STRAY_GAP_EM * line['em']


def cleaned(lines):
    """Read lines with their text mended and stray specks dropped."""
    lines = [{**line, 'text': mend(line['text'])} for line in lines if line.get('text') is not None]
    return [line for line in lines if not is_stray(line, lines)]


def halves(lines):
    """(left half, right half) of a split or room card's lines, read upright.
    The rightmost name starts the right half; a line across both is in
    neither."""
    middle = half_line(lines)
    if middle is None:
        return lines, []
    return ([line for line in lines if line['right'] <= middle],
            [line for line in lines if line['left'] >= middle])


def half_line(lines):
    """Where a split or room card's right half starts, read upright: just
    left of its rightmost name; None with fewer than two names."""
    names = sorted((line for line in lines if line['region'] == 'name'), key=lambda line: line['left'])
    if len(names) < 2:
        return None
    return names[-1]['left'] - HALF_MARGIN_EM * names[-1]['em']


EMPTY_FIELDS = ['name', 'manaCost', 'typeLine', 'rulesText', 'flavorText', 'power', 'toughness', 'loyalty',
                'defense', 'preText', 'postText']


def assemble_parts(parts, template):
    """A card whose text is all in parts ({'top': lines, 'bottom': lines}:
    split, aftermath and room cards): empty fields, and each part's."""
    return {'fields': dict.fromkeys(EMPTY_FIELDS),
            'parts': {name: fields_of(cleaned(lines), template) for name, lines in parts.items()}}


def assemble(lines, template):
    """Fields and parts of one image, in answer-key form."""
    lines = cleaned(lines)
    pre = [line for line in lines if line['region'] == 'pre']
    lines = [line for line in lines if line['region'] != 'pre']
    post, lines = post_text_split(lines, template)
    parts = split_parts(lines, template)
    result = {'fields': fields_of(parts.pop(''), template)}
    result['fields']['preText'] = pre_text(pre, lines, template)
    result['fields']['postText'] = '\n'.join(join(group) for group in paragraphs(post)) or None
    if parts:
        result['parts'] = {name: fields_of(part_lines, template, with_stats=False) for name, part_lines in parts.items()}
    return result
