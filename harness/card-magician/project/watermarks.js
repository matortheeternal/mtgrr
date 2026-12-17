// Gives some faces a watermark, as a designer picks one in Card Magician.
//
// EggHub designs carry no watermarks, so they are assigned at random over
// Card Magician's watermarks (watermarkOptions.js in its M15 Watermark
// module), so the image model learns each one apart from the card's color.
// Only the M15 Main template draws a watermark. "autodetect" is left out: it
// draws the card's own mana watermark (mana/<color>), which is in the list.
//
// The mana watermarks (mana/*, mana-pair/*) are drawn in full color, so
// designers put them only on cards without text, such as basic lands: a face
// with rules or flavor text gets one of the tinted watermarks, and a face
// without always gets a watermark, a full-color one three times in four.
import { sha256 } from '../../lib/hash.js';

const GUILDS = ['wu', 'wr', 'ub', 'ur', 'bg', 'rg', 'wb', 'br', 'wg', 'ug'];
const group = (name, ids) => ids.map(id => `${name}/${id}`);

export const WATERMARKS = [
    ...group('mana', ['w', 'u', 'b', 'r', 'g', 'c']),
    ...['mana-pair', 'ravnica', 'og-ravnica', 'ancient-ravnica'].flatMap(name => group(name, GUILDS)),
    ...group('strixhaven', ['lorehold', 'prismari', 'quandrix', 'silverquill', 'witherbloom']),
    ...group('alara', ['bant', 'esper', 'grixis', 'jund', 'naya']),
    ...group('capenna', ['brokers', 'cabaretti', 'maestros', 'obscura', 'riveteers']),
    ...group('innistrad', ['gavony', 'kessig', 'nephalia', 'stensia']),
    ...group('tarkir', ['abzan', 'jeskai', 'mardu', 'sultai', 'temur', 'atarka', 'dromoka', 'kolaghan', 'ojutai',
        'silumgar']),
    ...group('theros', ['akros', 'meletis', 'setessa']),
    ...group('mirrodin', ['mirrodin', 'phyrexia']),
    ...group('other', ['aetherprint', 'chaos', 'colorpie', 'desparked', 'foretell', 'jace-consortium', 'phyrexia',
        'planeswalker', 'seekersofcarmot'])
];

export const WATERMARK_TEMPLATES = new Set(['magic/M15/Main']);
export const FULL_COLOR = WATERMARKS.filter(id => /^mana(-pair)?\//.test(id));
const TINTED = WATERMARKS.filter(id => !FULL_COLOR.includes(id));
const TEXTLESS_FULL_COLOR = 0.75;

function hasText(face) {
    return Boolean(String(face.rulesText ?? '').trim() || String(face.flavorText ?? '').trim());
}

function pick(list, value) {
    return list[Math.floor(value * list.length)];
}

function fraction(hash, start) {
    return parseInt(hash.slice(start, start + 8), 16) / 2 ** 32;
}

/**
 * The card with watermarks on its Main faces: on `rate` of faces with text,
 * and on every face without.
 * @param {object} card - A converted card ({front, back?}).
 * @param {string} designId
 * @param {string} seed
 * @param {number} rate - The share of faces with text that get one, 0 to 1.
 */
export function withWatermarks(card, designId, seed, rate) {
    if (!rate) return card;
    const result = structuredClone(card);
    for (const faceKey of ['front', 'back']) {
        const face = result[faceKey];
        if (!face || !WATERMARK_TEMPLATES.has(face.template)) continue;
        const hash = sha256(`${seed}:watermark:${designId}:${faceKey}`);
        if (hasText(face)) {
            if (fraction(hash, 0) < rate) face.watermark = pick(TINTED, fraction(hash, 8));
        } else {
            face.watermark = pick(fraction(hash, 16) < TEXTLESS_FULL_COLOR ? FULL_COLOR : TINTED, fraction(hash, 8));
        }
    }
    return result;
}
