// Gives some faces template options, as a designer sets them in Card
// Magician: frame styles, art sizes, border colors, stamps, and how the text
// is fitted to its box.
//
// Most custom cards keep every option on Auto, so most faces do here. A share
// of faces (`style`) gets one to three options set to a value other than
// their default, picked from what the face's template offers
// (templates/templateOptions.json, written by templates/describe.js), so
// every value is drawn on some faces. The options that fit text to its box
// (chop, maximum font size, centering) are picked on their own (`fit`), as
// they move text but not the frame.
//
// Options a converter set from the card's content (a basic land's frame, a
// tall planeswalker) are kept.
import { readFileSync } from 'node:fs';
import { sha256 } from '../../lib/hash.js';

const SCHEMA = JSON.parse(readFileSync(new URL('../templates/templateOptions.json', import.meta.url), 'utf8'));

// Fields set like options that are not in the template's options panel.
const STAMP_KINDS = ['standard', 'universes-beyond', 'acorn', 'heart', 'alchemy', 'alchemy-old'];
const CARD_STAMP = {
    id: 'cardStamp', type: 'select', default: 'autodetect',
    choices: ['none', ...STAMP_KINDS, ...STAMP_KINDS.map(kind => `flat/${kind}`)].map(id => ({ id }))
};

const FIT = new Set(['chopTop', 'chopBottom', 'maxFontSize', 'centerText']);
// Options not set for now, with why. (meldStyle was skipped until Card
// Magician's 0 x 0 meld export was fixed, 54b1db71.) watermarkStyle: a fixed
// style can hide the watermark (light/blue on a blue box) while the label
// still has it; Auto keeps it visible.
const SKIPPED = new Set(['watermarkStyle']);
// Options that draw nothing unless the face sets this field.
const NEEDS = { watermarkStyle: 'watermark' };
// Ranges, in the template's CSS pixels, for the free-text fit options. A text
// box is about 160 px tall and its text 19 px at most by default.
const FIT_RANGES = { chopTop: [4, 40], chopBottom: [4, 40], maxFontSize: [12, 26] };

// How often an option is picked, relative to the others: the frame and the
// art size change most of what is drawn around the text.
const WEIGHTS = { frame: 4, artSize: 3, borderColor: 2, cardStamp: 2 };
const OPTION_COUNTS = [[1, 0.5], [2, 0.3], [3, 0.2]];
// Options that make a template what it is get a share of their own, on top of
// the style options, so that each of their values is drawn often enough: an
// adventure's frame (normal, Spotlight, reversed) and its page style.
const FEATURED = {
    'magic/M15/Adventure': { frame: 0.25, pageStyle: 0.25 }
};
// A border color is one of the presets or, this often, any color.
const HEX_BORDER = 0.3;

/** A deterministic stream of fractions in [0, 1) from a string. */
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

function pick(list, random) {
    return list[Math.floor(random() * list.length)];
}

function weightedPick(entries, random) {
    const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
    let target = random() * total;
    for (const [value, weight] of entries) {
        target -= weight;
        if (target < 0) return value;
    }
    return entries.at(-1)[0];
}

// A non-empty subset of ids.
function subset(ids, random) {
    for (;;) {
        const chosen = ids.filter(() => random() < 0.5);
        if (chosen.length) return chosen;
    }
}

// The value an option shows when nothing is set: its default, its Auto
// choice, or else its first choice.
function defaultValue(option) {
    if (option.default !== undefined && option.default !== null) return option.default;
    const auto = option.choices?.find(choice => choice.computed);
    return auto?.id ?? option.choices?.[0]?.id ?? null;
}

// Choices other than the one shown by default; a nested menu's groups are
// flattened.
function otherChoices(option) {
    const shown = defaultValue(option);
    return (option.choices ?? []).flatMap(choice => choice.items ?? [choice])
        .filter(choice => !choice.computed && choice.id !== shown).map(choice => choice.id);
}

function hexColor(random) {
    return `#${Math.floor(random() * 0x1000000).toString(16).padStart(6, '0')}`;
}

function numberValue(option, random) {
    const step = option.step ?? 1;
    const steps = Math.floor((option.max - option.min) / step);
    for (;;) {
        const value = option.min + Math.floor(random() * (steps + 1)) * step;
        if (value !== option.default) return value;
    }
}

function integerIn([low, high], random) {
    return low + Math.floor(random() * (high - low + 1));
}

/** A value other than the default for one option, or null if there is none. */
export function optionValue(option, random) {
    if (option.id === 'borderColor' && random() < HEX_BORDER) return hexColor(random);
    if (Object.hasOwn(FIT_RANGES, option.id)) return String(integerIn(FIT_RANGES[option.id], random));
    switch (option.type) {
    case 'select':
    case 'nested-menu': {
        const choices = otherChoices(option);
        return choices.length ? pick(choices, random) : null;
    }
    case 'multiselect':
        return option.choices?.length ? subset(option.choices.map(choice => choice.id), random) : null;
    case 'checkboxlist': {
        if (!option.choices?.length) return null;
        const chosen = new Set(subset(option.choices.map(choice => choice.id), random));
        return Object.fromEntries(option.choices.map(choice => [choice.id, chosen.has(choice.id)]));
    }
    case 'number':
        return Number.isFinite(option.min) && Number.isFinite(option.max) ? numberValue(option, random) : null;
    default:
        return null;
    }
}

/**
 * The options a template offers, with the card stamp where its form has one.
 * Values the template sets when it is picked (a token's centered short text)
 * are their defaults.
 */
export function templateOptions(template) {
    const entry = SCHEMA.templates[template];
    if (!entry) return [];
    const options = entry.options.map(option => (Object.hasOwn(entry.fieldValues, option.id)
        ? { ...option, default: entry.fieldValues[option.id] } : option));
    return [...options, ...(entry.form.includes('cardStamp') ? [CARD_STAMP] : [])];
}

/** Ids of every option a template offers, for recording what a face set. */
export function optionIds(template) {
    return templateOptions(template).map(option => option.id);
}

// Option values for one face: `count` options from `pool`, by weight.
function sampleFrom(pool, count, random) {
    const remaining = [...pool];
    const values = {};
    while (remaining.length && Object.keys(values).length < count) {
        const option = weightedPick(remaining.map(entry => [entry, WEIGHTS[entry.id] ?? 1]), random);
        remaining.splice(remaining.indexOf(option), 1);
        const value = optionValue(option, random);
        if (value !== null) values[option.id] = value;
    }
    return values;
}

/**
 * Option values for one face, or {} when the face keeps its defaults.
 * @param {object} face - A converted face, with its template.
 * @param {string} key - What the face's choices are drawn from (seed, design, face).
 * @param {{style?: number, fit?: number}} rates - Shares of faces given style and fit options.
 */
export function faceOptions(face, key, { style = 0, fit = 0 } = {}) {
    const random = stream(`options:${key}`);
    const available = templateOptions(face.template)
        .filter(option => !SKIPPED.has(option.id) && !Object.hasOwn(face, option.id))
        .filter(option => !NEEDS[option.id] || face[NEEDS[option.id]]);
    const values = {};
    if (random() < style) {
        const count = weightedPick(OPTION_COUNTS, random);
        Object.assign(values, sampleFrom(available.filter(option => !FIT.has(option.id)), count, random));
    }
    if (style > 0) {
        for (const [id, rate] of Object.entries(FEATURED[face.template] ?? {})) {
            const option = available.find(entry => entry.id === id);
            const roll = random();
            if (!option || Object.hasOwn(values, id) || roll >= rate) continue;
            const value = optionValue(option, random);
            if (value !== null) values[id] = value;
        }
    }
    if (random() < fit) {
        const count = random() < 0.7 ? 1 : 2;
        Object.assign(values, sampleFrom(available.filter(option => FIT.has(option.id)), count, random));
    }
    return values;
}

/**
 * The card with options on some of its faces.
 * @param {object} card - A converted card ({front, back?}).
 * @param {string} designId
 * @param {string} seed
 * @param {{style?: number, fit?: number}} rates
 */
export function withOptions(card, designId, seed, rates) {
    if (!rates.style && !rates.fit) return card;
    const result = structuredClone(card);
    for (const faceKey of ['front', 'back']) {
        const face = result[faceKey];
        if (face?.template) Object.assign(face, faceOptions(face, `${seed}:${designId}:${faceKey}`, rates));
    }
    return result;
}

/** The options a face sets, by id, for its answer key. */
export function setOptions(face) {
    const values = {};
    for (const id of optionIds(face.template)) {
        if (Object.hasOwn(face, id) && face[id] !== null && face[id] !== undefined) values[id] = face[id];
    }
    return values;
}
