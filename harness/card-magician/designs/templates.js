// Restyles converted designs into the Card Magician templates a run renders.
//
// DesignConverter.js converts each design into the template a Card Magician user would
// pick first (M15 for cards, M20 for emblems and helper cards). Most layouts
// can also be drawn in other templates: Classic frames, M20 and Spotlight
// tokens, the textless land. A run names the templates it renders
// (--templates); each design goes to one of those that can show it, picked
// from the design's seed, so a run over several templates splits its designs
// between them and the same design always lands in the same one.
//
// Restyling keeps what the target template's form can show and rejects a
// design that would lose text a reader must see (a Classic split's fuse text,
// a mana cost on a Map).
import { sha256 } from '../../lib/hash.js';
import Rejection from '../../lib/Rejection.js';
import DesignConverter from '../../designs/DesignConverter.js';

// The Spotlight Map frame is drawn, as in canon, only on the back face of a
// transforming card, when that face is a Land or Legendary Land (so never
// with a P/T or mana cost).
const MAP = 'magic/Spotlight/Map';
const MAP_TYPE = /^(?:Legendary )?Land$/;
const TRANSFORM_FRONT = 'day';

function hasMapBack(design) {
    const { front, back } = design.card;
    return design.layout === 'double-faced' && front.faceSymbol === TRANSFORM_FRONT
        && MAP_TYPE.test(back?.superType ?? '');
}

// Templates a converted front face can be restyled into, by layout, best
// known first. A layout or template not listed stays as converted.
const CANDIDATES = {
    main: { 'magic/M15/Main': ['magic/M15/Main', 'magic/Classic/Main'] },
    leveler: { 'magic/M15/Main': ['magic/M15/Main', 'magic/Classic/Main'] },
    land: {
        'magic/M15/Main': ['magic/M15/Land', 'magic/M15/Main', 'magic/Classic/Main']
    },
    walker: { 'magic/M15/Walker': ['magic/M15/Walker', 'magic/Classic/Walker'] },
    saga: {
        'magic/M15/Saga': ['magic/M15/Saga', 'magic/Classic/Saga'],
        'magic/M15/SagaCreature': ['magic/M15/SagaCreature', 'magic/Classic/Saga']
    },
    token: {
        'magic/M15/Token': ['magic/M15/Token', 'magic/M20/Token', 'magic/Classic/Token']
    },
    emblem: { 'magic/M20/Emblem': ['magic/M20/Emblem', 'magic/M20/MechanicEmblem'] },
    reminder: { 'magic/M20/Mechanic': ['magic/M20/Mechanic', 'magic/M20/MechanicEmblem'] },
    split: { 'magic/M15/Split': ['magic/M15/Split', 'magic/Classic/Split'] }
};

// Every template a design can be rendered in.
export const TEMPLATES = [...new Set([
    'magic/M15/Main', 'magic/M15/Walker', 'magic/M15/Saga', 'magic/M15/SagaCreature', 'magic/M15/Class',
    'magic/M15/Token', 'magic/M15/Adventure', 'magic/M15/Split', 'magic/M15/Room', 'magic/M15/Aftermath',
    'magic/M15/Battle', 'magic/M20/Archetypes', MAP,
    ...Object.values(CANDIDATES).flatMap(byTemplate => Object.values(byTemplate).flat())
])].sort();

// Templates held out of training: presets leave them out, and a run can
// still name them. (The M20 emblem and helper templates were held out until
// their template fixes landed, 2026-12-17.)
export const HELD_OUT = new Set([]);

const family = prefix => () => TEMPLATES.filter(id => id.startsWith(prefix) && !HELD_OUT.has(id));

// Names a run can give in --templates besides template ids.
const PRESETS = {
    all: family('magic/'),
    m15: family('magic/M15/'),
    classic: family('magic/Classic/'),
    m20: family('magic/M20/'),
    spotlight: family('magic/Spotlight/'),
    'held-out': () => [...HELD_OUT]
};

/** "m15,Classic/Main" -> template ids. */
export function parseTemplates(list) {
    const ids = list.split(',').map(name => name.trim()).filter(Boolean).flatMap(name => {
        if (Object.hasOwn(PRESETS, name.toLowerCase())) return PRESETS[name.toLowerCase()]();
        const id = name.startsWith('magic/') ? name : `magic/${name}`;
        if (!TEMPLATES.includes(id)) throw new Error(`Unknown template: ${name}`);
        return [id];
    });
    return [...new Set(ids)];
}

function without(face, keys) {
    const copy = { ...face };
    for (const key of keys) delete copy[key];
    return copy;
}

function hasManaCost(face) {
    return Boolean(face.manaCost?.symbols);
}

// A paragraph, not a one-word caption such as "Reminder".
function isParagraph(text) {
    return /\s/.test(String(text ?? '').trim());
}

const BASIC = /\bbasic\b/i;
const SNOW = /\bsnow\b/i;

// M15 and M20 tokens center short text, as the templates do when a designer
// picks them, and use the tall text box for text of more than TALL_TOKEN_LINES
// lines, at about TOKEN_LINE_CHARACTERS characters a line (rules and flavor).
const TALL_TOKEN_LINES = 4;
const TOKEN_LINE_CHARACTERS = 40;
const MARKUP = /\[\/?[a-z]+\]/gi;
const SYMBOL = /\{[^}]*\}/g;

export function textLines(face) {
    const paragraphs = [face.rulesText, face.flavorText]
        .flatMap(text => String(text ?? '').split('\n'))
        .map(line => line.replace(MARKUP, '').replace(SYMBOL, 'xx').trim())
        .filter(Boolean);
    return paragraphs.reduce((sum, line) => sum + Math.ceil(line.length / TOKEN_LINE_CHARACTERS), 0);
}

function token(face) {
    return {
        ...face,
        rarity: 'token',
        centerText: 'short',
        otherFrameOptions: { ...face.otherFrameOptions, tall: textLines(face) > TALL_TOKEN_LINES }
    };
}

// Face restyles by target template: (face, design) -> face. Fields a
// template's form does not have are dropped; text it cannot show is a
// rejection. Templates that set a default rarity when picked (their
// fieldValues) set it here too.
const FACES = {
    'magic/Classic/Main': face => without(face, ['faceSymbol', 'setCode']),
    'magic/Classic/Walker': face => without(face, ['faceSymbol', 'setCode', 'otherFrameOptions']),
    'magic/Classic/Saga': face => {
        if (face.postText) throw new Rejection('classic-saga-post-text');
        return { ...without(face, ['faceSymbol', 'setCode', 'postText']), flavorText: null };
    },
    'magic/Classic/Token': face => ({ ...without(face, ['setCode']), rarity: 'token' }),
    'magic/M15/Token': token,
    'magic/M20/Token': token,
    'magic/Spotlight/Map': face => {
        if (hasManaCost(face)) throw new Rejection('map-mana-cost');
        return without(face, ['manaCost', 'colorOverride', 'watermark', 'power', 'toughness', 'showPT']);
    },
    'magic/M15/Land': face => {
        if (face.flavorText) throw new Rejection('land-flavor-text');
        return {
            ...without(face, ['manaCost', 'rulesText', 'flavorText', 'power', 'toughness', 'showPT',
                'colorOverride', 'watermark']),
            frame: SNOW.test(face.superType) ? 'snow' : 'basic'
        };
    },
    'magic/M20/MechanicEmblem': (face, design, seed) => {
        // A lead paragraph moves into the text; a caption is dropped.
        const paragraphs = [isParagraph(face.preText) ? face.preText : null, face.rulesText]
            .filter(Boolean).join('\n').split('\n').filter(line => line.trim());
        return {
            ...without(face, ['superType', 'subType', 'flavorText', 'preText']),
            rulesText: paragraphs.join(hasSections(paragraphs, seed) ? '\n\n' : '\n'),
            preText: '',
            rarity: 'helper'
        };
    }
};

// Three in four mechanic emblems with two to six paragraphs draw each in a
// section of its own, as The Ring does (sections are separated by a blank
// line). A list stays one section; more sections than fit run off the card.
const LIST_ITEM = /^\s*[-•*] /;
const MAX_SECTIONS = 6;

function hasSections(paragraphs, seed) {
    if (paragraphs.length < 2 || paragraphs.length > MAX_SECTIONS) return false;
    if (paragraphs.some(line => LIST_ITEM.test(line))) return false;
    return parseInt(sha256(`${seed}:sections`).slice(0, 8), 16) % 4 !== 0;
}

// Card-level restyles, for templates whose parts are not faces.
const CARDS = {
    'magic/Classic/Split': front => {
        if (front.fuseText) throw new Rejection('classic-split-fuse-text');
        return without(front, ['setCode']);
    }
};

// Art slots by target template, when they differ from the layout's. Emblems
// can show a planeswalker symbol without art; one in four does.
const ART_SLOTS = {
    'magic/M20/MechanicEmblem': () => ['front.artImage'],
    'magic/M20/Emblem': (design, seed) => (seed % 4 ? ['front.artImage'] : [])
};

/**
 * @param {{card: object, layout: string, artSlots: string[]}} design - DesignConverter's output
 * @param {string} template - a template id
 * @param {number} seed - the design's seed
 * @returns {{card: object, artSlots: string[]}}
 */
export function restyle(design, template, seed) {
    if (template === MAP && hasMapBack(design)) {
        const back = FACES[MAP]({ ...design.card.back, template: MAP });
        return { card: { ...design.card, back }, artSlots: design.artSlots };
    }
    const front = design.card.front;
    let restyled = front.template === template ? front : { ...front, template };
    if (FACES[template]) restyled = FACES[template](restyled, design, seed);
    if (CARDS[template]) restyled = CARDS[template](restyled, design);
    // Basic lands print "L" as their rarity in any frame.
    if (design.layout === 'land' && BASIC.test(front.superType ?? '')) restyled = { ...restyled, rarity: 'land' };
    return {
        card: { ...design.card, front: restyled },
        artSlots: ART_SLOTS[template]?.(design, seed) ?? design.artSlots
    };
}

/** Templates a converted design can be drawn in. */
export function candidates(design) {
    const front = design.card.front.template;
    if (hasMapBack(design)) return [front, MAP];
    const listed = CANDIDATES[design.layout]?.[front];
    return listed ?? [front];
}

/**
 * Converts EggHub designs into card data for the templates a run renders.
 * Results are DesignConverter's, with the template each design was restyled into.
 */
export default class CardMagicianConverter {
    /**
     * @param {object} symbols - a SymbolNormalizer
     * @param {string[]} templates - template ids the run renders
     */
    constructor(symbols, templates) {
        this.converter = new DesignConverter(symbols);
        this.templates = new Set(templates);
    }

    // The run's templates that fit, in an order fixed by the design's seed.
    // A Map back face needs its front's template rendered too; other
    // double-faced designs need both faces' templates.
    choices(design, seed) {
        const { front, back } = design.card;
        const fits = template => {
            if (!this.templates.has(template)) return false;
            if (template === MAP && hasMapBack(design)) return this.templates.has(front.template);
            return !back || this.templates.has(back.template);
        };
        const ranked = candidates(design)
            .filter(fits)
            .map(template => ({ template, rank: sha256(`${seed}:${template}`) }))
            .sort((a, b) => a.rank.localeCompare(b.rank))
            .map(choice => choice.template);
        // Few designs can have a Map back face, so all of them do when the
        // run renders Maps.
        return ranked.includes(MAP) ? [MAP, ...ranked.filter(template => template !== MAP)] : ranked;
    }

    /**
     * @returns {{card: object, layout: string, template: string, artSlots: string[]} | {rejected: string}}
     */
    convert(card, context) {
        const design = this.converter.convert(card, context);
        if (design.rejected) return design;
        const choices = this.choices(design, context.seed);
        if (!choices.length) return { rejected: 'template-not-rendered' };
        let rejection = null;
        for (const template of choices) {
            try {
                const restyled = restyle(design, template, context.seed);
                const designer = String(card.designer ?? '').trim();
                return { ...design, ...restyled, template, ...(designer ? { designer } : {}) };
            } catch (error) {
                if (!(error instanceof Rejection)) throw error;
                rejection ??= error.reason;
            }
        }
        return { rejected: rejection };
    }
}
