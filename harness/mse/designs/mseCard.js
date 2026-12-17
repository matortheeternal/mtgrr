// Turns converted designs (card-magician/designs/m15.js) into Magic Set
// Editor cards, so both renderers draw the same designs.
//
// Each layout has an MSE stylesheet. Text moves from Card Magician's syntax
// to MSE's tagged text: {X} symbols become <sym> runs, _emphasis_ becomes
// <i>. MSE italicizes reminder text itself, as Card Magician does.
import { Rejection } from '../../card-magician/designs/m15.js';

export const STYLESHEETS = {
    main: 'm15-altered',
    land: 'm15-altered',
    walker: 'm15-mainframe-planeswalker',
    saga: 'm15-saga'
};

const RARITIES = {
    common: 'common',
    uncommon: 'uncommon',
    rare: 'rare',
    mythic: 'mythic rare',
    special: 'special'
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

function flavorField(face) {
    if (!face.flavorText) return {};
    if (/[<>]/.test(face.flavorText)) throw new Rejection('mse-angle-brackets');
    return { flavor_text: `<i-flavor>${face.flavorText}</i-flavor>` };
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

/**
 * @param {{card: object, layout: string}} design - a converted design
 * @returns {{stylesheet: string, fields: object, styling?: object}} the
 *   card's stylesheet, field values, and stylesheet options of its own
 */
export function mseCard(design) {
    const stylesheet = STYLESHEETS[design.layout];
    if (!stylesheet) throw new Rejection(`mse-layout-${design.layout}`);
    const face = design.layout === 'land' ? FACES.main : FACES[design.layout];
    return { stylesheet, ...face(design.card.front) };
}
