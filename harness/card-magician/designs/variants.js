// Design variants that render more of what EggHub rarely has, applied to
// converted designs before any renderer sees them (Card Magician, MSE and
// Card Conjurer all draw the same converted designs).
//
// - Phyrexian mana: EggHub has few Phyrexian symbols (186 in 1.09M training
//   lines of mixed-v2, 7 of them green), and their colors differ only in the
//   circle behind the same glyph. withPhyrexian turns a design's colored mana
//   symbols into Phyrexian ones of random colors, so the reader learns the
//   color from the pixels rather than from the frame.
// - Saga creature postText: no training saga creature has text after its
//   chapters. withSagaPostText gives some a short paragraph taken from other
//   designs.
import { sha256 } from '../../lib/hash.js';

const COLORS = 'WUBRG';
const COLORED = /\{([WUBRG])\}/g;
// Text fields keep their symbols as written; names, flavor text and
// template ids never hold mana symbols worth rewriting.
const SKIPPED_KEYS = new Set(['name', 'flavorText', 'template', 'faceSymbol', 'watermark']);

function fraction(hash, start = 0) {
    return parseInt(hash.slice(start, start + 8), 16) / 2 ** 32;
}

/** The colored mana symbols ({W} ... {G}) in a converted card, cost included. */
export function coloredSymbols(card, manaScribe) {
    let count = 0;
    walk(card, {
        text: text => { count += (text.match(COLORED) ?? []).length; return text; },
        cost: braces => { count += (braces.match(COLORED) ?? []).length; return braces; }
    }, manaScribe);
    return count;
}

// Calls `text` on every rules-like string and `cost` on every mana cost (in
// {X} notation), replacing each with what they return.
function walk(value, visit, manaScribe) {
    if (Array.isArray(value)) return value.forEach((item, index) => {
        if (typeof item === 'string') value[index] = visit.text(item);
        else walk(item, visit, manaScribe);
    });
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
        if (key === 'manaCost' && typeof item?.symbols === 'string' && item.symbols) {
            const braces = manaScribe.ManaCost.parse(item.symbols).toString(true);
            const rewritten = visit.cost(braces);
            if (rewritten !== braces) item.symbols = manaScribe.ManaCost.parse(rewritten).toString();
        } else if (typeof item === 'string') {
            if (!SKIPPED_KEYS.has(key)) value[key] = visit.text(item);
        } else {
            walk(item, visit, manaScribe);
        }
    }
}

/**
 * The card with, on `rate` of designs, every colored mana symbol turned into
 * a Phyrexian one ({G} -> {H/R}) of a random color.
 */
export function withPhyrexian(card, designId, seed, rate, manaScribe) {
    if (!rate || fraction(sha256(`${seed}:phyrexian:${designId}`)) >= rate) return card;
    const result = structuredClone(card);
    let index = 0;
    const rewrite = text => text.replace(COLORED, () => {
        const color = COLORS[Math.floor(fraction(sha256(`${seed}:phyrexian:${designId}:${index++}`)) * COLORS.length)];
        return `{H/${color}}`;
    });
    walk(result, { text: rewrite, cost: rewrite }, manaScribe);
    return result;
}

const POST_TEXT_MAX = 90;

/**
 * Short one-paragraph rules texts of the given designs ("Flying", "{T}: Add
 * {G}."), to borrow as saga creature postText. Reminder-only paragraphs and
 * chapter lines are left out.
 */
export function postTextPool(designs) {
    const pool = new Set();
    for (const design of designs) {
        for (const face of [design.card.front, design.card.back]) {
            if (!face?.rulesText || face.template !== 'magic/M15/Main') continue;
            for (const paragraph of face.rulesText.split('\n')) {
                const text = paragraph.trim();
                // Not reminder text, loyalty abilities ([-3]: ...), modes (• ...) or "Choose one —".
                if (text.length >= 5 && text.length <= POST_TEXT_MAX && !/^[([•]/.test(text) && !/[\u2014—]\s*$/.test(text))
                    pool.add(text);
            }
        }
    }
    return [...pool].sort();
}

/**
 * The card with, on `rate` of saga creature faces without postText, a
 * paragraph from `pool` as postText.
 */
export function withSagaPostText(card, designId, seed, rate, pool) {
    if (!rate || !pool.length) return card;
    let result = card;
    for (const faceKey of ['front', 'back']) {
        const face = card[faceKey];
        if (face?.template !== 'magic/M15/SagaCreature' || face.postText) continue;
        const hash = sha256(`${seed}:post-text:${designId}:${faceKey}`);
        if (fraction(hash) >= rate) continue;
        if (result === card) result = structuredClone(card);
        result[faceKey].postText = pool[Math.floor(fraction(hash, 8) * pool.length)];
    }
    return result;
}
