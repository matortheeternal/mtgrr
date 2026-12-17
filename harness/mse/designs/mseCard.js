// Turns converted designs (card-magician/designs/m15.js) into Magic Set
// Editor cards, so both renderers draw the same designs.
//
// Each layout has one or more MSE stylesheets, mirroring Card Magician's
// templates (M15, the old and 8th-edition frames for Classic, tokens,
// emblems, adventures, split, aftermath and battles); each design is drawn
// in one of them, picked from the design. Text moves from Card Magician's
// syntax to MSE's tagged text: {X} symbols become <sym> runs, _emphasis_
// becomes <i>. MSE italicizes reminder text itself, as Card Magician does.
import { sha256 } from '../../lib/hash.js';
import { Rejection } from '../../card-magician/designs/m15.js';

// Stylesheets by layout, with how often each is picked.
export const STYLES = {
    main: [['m15-altered', 6], ['new', 2], ['old', 2]],
    land: [['m15-altered', 4], ['m15-textless-land', 3], ['new', 1], ['old', 1]],
    walker: [['m15-mainframe-planeswalker', 1]],
    saga: [['m15-saga', 1]],
    token: [['m15-mainframe-tokens', 3], ['new-token', 1], ['old-token', 1]],
    emblem: [['m20-emblems', 1]],
    adventure: [['m15-adventure', 1]],
    split: [['m15-split-fusable', 1]],
    aftermath: [['m15-aftermath', 1]],
    battle: [['m15-mainframe-battles', 1]]
};

// The layouts an MSE run can render, and every stylesheet it may use.
export const STYLESHEETS = Object.fromEntries(Object.entries(STYLES).map(([layout, styles]) => [layout, styles[0][0]]));
export const ALL_STYLESHEETS = [...new Set(Object.values(STYLES).flat().map(([style]) => style))];

const RARITIES = {
    common: 'common',
    uncommon: 'uncommon',
    rare: 'rare',
    mythic: 'mythic rare',
    special: 'special',
    land: 'basic land'
};

// A loyalty ability as the converter writes it: "+1: text", "−3: text".
const LOYALTY_ABILITY = /^([+−]?(?:\d+|X)): (.*)$/;
// The M15 Planeswalker frame has room for four abilities.
const WALKER_ABILITIES = 4;
const SYMBOL_RUN = /(?:\{[^{}]+\})+/g;
const EMPHASIS = /_([^_]+)_/g;
// Saga chapters as the converter writes them: "I — text", "I, II — text".
const CHAPTER = /^((?:[IVX]+)(?:, [IVX]+)*) — (.*)$/;
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
const BOX_COUNTS = ['one', 'two', 'three', 'four', 'five', 'six'];

/** MSE tagged text for Card Magician rules text. */
export function taggedText(text) {
    // MSE escapes a literal "<" in tagged text; no design needs one.
    if (/[<>]/.test(text)) throw new Rejection('mse-angle-brackets');
    return text
        .replace(SYMBOL_RUN, run => `<sym>${run.slice(1, -1).split('}{').join('')}</sym>`)
        .replace(EMPHASIS, '<i>$1</i>');
}

function typeFields(face) {
    return {
        super_type: `<word-list-type-en>${face.superType}</word-list-type-en>`,
        sub_type: face.subType
    };
}

function commonFields(face) {
    return {
        name: face.name,
        casting_cost: face.manaCost?.symbols ?? '',
        ...typeFields(face),
        rarity: RARITIES[face.rarity] ?? 'common',
        illustrator: face.illustrator ?? ''
    };
}

// The fields of a second half (an adventure, the other half of a split or
// aftermath card): MSE names them "name 2", "casting cost 2", ...
function secondFields(face) {
    if (/[<>]/.test(face.flavorText ?? '')) throw new Rejection('mse-angle-brackets');
    return {
        name_2: face.name,
        casting_cost_2: face.manaCost?.symbols ?? '',
        super_type_2: `<word-list-type-en>${face.superType ?? ''}</word-list-type-en>`,
        sub_type_2: face.subType ?? '',
        rule_text_2: taggedText(face.rulesText ?? ''),
        ...(face.flavorText ? { flavor_text_2: `<i-flavor>${face.flavorText}</i-flavor>` } : {}),
        ...(face.showPT ? { power_2: face.power, toughness_2: face.toughness } : {})
    };
}

function flavorField(face) {
    if (!face.flavorText) return {};
    if (/[<>]/.test(face.flavorText)) throw new Rejection('mse-angle-brackets');
    return { flavor_text: `<i-flavor>${face.flavorText}</i-flavor>` };
}

// A card's rules and flavor text in its "text" field, as MSE users type it.
function textField(face) {
    return {
        rule_text: taggedText(face.rulesText ?? ''),
        ...flavorField(face)
    };
}

const FACES = {
    main(face) {
        return {
            fields: {
                ...commonFields(face),
                rule_text: taggedText(face.rulesText),
                ...flavorField(face),
                ...(face.showPT ? { power: face.power, toughness: face.toughness } : {})
            }
        };
    },

    token(face) {
        return FACES.main({ ...face, rarity: 'common' });
    },

    emblem(face) {
        return { fields: { ...commonFields({ ...face, rarity: 'special' }), ...textField(face) } };
    },

    // The main card's fields, and the adventure's as the second card.
    adventure(face) {
        return { fields: { ...FACES.main(face).fields, ...secondFields(face.adventure) } };
    },

    // MSE's split card has the left half (Card Magician's bottom) first.
    split(face) {
        if (face.template?.endsWith('/Room')) throw new Rejection('mse-room');
        const fields = { ...FACES.main({ ...face.bottom, rarity: face.rarity, illustrator: face.illustrator }).fields,
            ...secondFields(face.top) };
        if (face.fuseText) fields.rule_text_3 = taggedText(face.fuseText);
        return { fields };
    },

    aftermath(face) {
        return { fields: { ...FACES.main({ ...face.top, rarity: face.rarity, illustrator: face.illustrator }).fields,
            ...secondFields(face.bottom) } };
    },

    // A battle's defense is MSE's loyalty field.
    battle(face) {
        const { fields } = FACES.main(face);
        return { fields: { ...fields, loyalty: face.defense } };
    },

    // An M15 Planeswalker's abilities are its "level N text" fields, and
    // "loyalty cost N" holds the cost of the Nth, drawn in a badge beside it.
    // MSE users type the minus sign as a hyphen (all of EggHub's do).
    walker(face) {
        const paragraphs = face.rulesText.split('\n');
        if (paragraphs.length > WALKER_ABILITIES) throw new Rejection('mse-walker-abilities');
        const fields = { ...commonFields(face) };
        paragraphs.forEach((paragraph, index) => {
            const match = paragraph.match(LOYALTY_ABILITY);
            if (match) fields[`loyalty_cost_${index + 1}`] = match[1].replace('−', '-');
            fields[`level_${index + 1}_text`] = taggedText(match ? match[2] : paragraph);
        });
        return { fields: { ...fields, loyalty: face.loyalty } };
    },

    // Chapter texts go in "level N text" fields, one text box per entry;
    // the stylesheet draws the chapter numbers as images, snapped to their
    // boxes ("1,1,2" puts chapters I and II beside the first box).
    saga(face) {
        const chapters = face.rulesText.split('\n').map(line => {
            const match = line.match(CHAPTER);
            if (!match) throw new Rejection('mse-saga-chapters');
            return { numbers: match[1].split(', '), text: match[2] };
        });
        if (chapters.length > BOX_COUNTS.length) throw new Rejection('mse-saga-chapters');
        const fields = { ...commonFields(face) };
        const snaps = [];
        chapters.forEach((chapter, index) => {
            for (const number of chapter.numbers) {
                if (ROMAN.indexOf(number) !== snaps.length) throw new Rejection('mse-saga-chapters');
                snaps.push(index + 1);
            }
            fields[`level_${index + 1}_text`] = taggedText(chapter.text);
        });
        if (face.showPT) Object.assign(fields, { power: face.power, toughness: face.toughness });
        return {
            fields,
            styling: { chapter_textboxes: BOX_COUNTS[chapters.length - 1], snap_chapter_to_box: snaps.join(',') }
        };
    }
};

function stream(key) {
    let hash = sha256(key);
    let offset = 0;
    let round = 0;
    return () => {
        if (offset + 8 > hash.length) {
            hash = sha256(`${key}:${++round}`);
            offset = 0;
        }
        const value = parseInt(hash.slice(offset, offset + 8), 16) / 2 ** 32;
        offset += 8;
        return value;
    };
}

function weighted(entries, random) {
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    let target = random() * total;
    for (const [value, weight] of entries) {
        target -= weight;
        if (target < 0) return value;
    }
    return entries.at(-1)[0];
}

/** The stylesheet a design is drawn in, fixed by the design. */
export function styleOf(design) {
    const styles = STYLES[design.layout];
    if (!styles) throw new Rejection(`mse-layout-${design.layout}`);
    return weighted(styles, stream(`mse-style:${sha256(JSON.stringify(design.card))}`));
}

/**
 * @param {{card: object, layout: string}} design - a converted design
 * @param {{style?: string}} [options] - a stylesheet to use instead of the design's own
 * @returns {{stylesheet: string, fields: object, styling?: object}} the
 *   card's stylesheet, field values, and stylesheet options of its own
 */
export function mseCard(design, { style } = {}) {
    const stylesheet = style ?? styleOf(design);
    const face = { land: FACES.main, token: FACES.token }[design.layout] ?? FACES[design.layout];
    if (!face) throw new Rejection(`mse-layout-${design.layout}`);
    return { stylesheet, ...face(design.card.front) };
}

// Frame options a designer sets in m15-altered's "frames" (most cards set none).
const M15_FRAMES = ['borderless art', 'fullart', 'devoid', 'clear', 'legend', 'miracle', 'nyx', 'snow',
    'universes beyond', 'inverted', 'puma', 'vehicle'];
const BORDERS = [['rgb(255,255,255)', 3], ['rgb(200,200,200)', 2], ['rgb(220,180,60)', 2]];

/**
 * Card-level variety, as designers set it: a border color and frame options
 * on a share of cards (`rate`). @returns {{fields: object, styling: object}}
 */
export function mseOptions(card, key, rate) {
    const random = stream(`mse-options:${key}`);
    if (!rate || random() >= rate) return { fields: {}, styling: {} };
    const fields = {};
    const styling = {};
    if (random() < 0.5) {
        fields.border_color = random() < 0.3
            ? `rgb(${[0, 0, 0].map(() => Math.floor(random() * 256)).join(',')})` : weighted(BORDERS, random);
    }
    if (card.stylesheet === 'm15-altered' && (random() < 0.7 || !fields.border_color)) {
        const count = random() < 0.7 ? 1 : 2;
        const frames = new Set();
        while (frames.size < count) frames.add(M15_FRAMES[Math.floor(random() * M15_FRAMES.length)]);
        styling.frames = [...frames].join(', ');
    }
    return { fields, styling };
}
