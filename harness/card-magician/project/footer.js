// Fills the footer of cards as designers' projects fill theirs in Card
// Magician: collector numbers in the formats people type, set codes,
// languages, illustrators, designer credits, footnotes and legal lines.
//
// In real projects every card shows a rarity character, a collector number,
// a set code, a language and an illustrator, mostly from project defaults
// (user, 2026-12-17); some sets add a designer, legal text or a footnote
// (Card Magician's "vorthos" text: pronouns or extra legal lines). So every
// card here gets a number (typed in most, Card Magician's automatic one in
// the rest), a set code and an illustrator (made up when the design has
// none), and the optional fields at their own rates. A card sets only fields
// its template's form shows (a Classic footer has no designer or language).
// Where the rarity character sits (before or after the collector number) is
// a project setting; the label exporter applies it per card
// (card.mtgrr.project).
import { readFileSync } from 'node:fs';
import { sha256 } from '../../lib/hash.js';

const SCHEMA = JSON.parse(readFileSync(new URL('../templates/templateOptions.json', import.meta.url), 'utf8'));

const LANGUAGES = ['DE', 'FR', 'IT', 'ES', 'PT', 'JA', 'KO', 'RU', 'ZHS', 'ZHT', 'CS', 'CT', 'PH', 'LA', 'NL', 'PL'];
const OWNERS = ['Wizards of the Coast', 'Wizards of the Coast LLC', 'Hasbro'];
const LEGAL_FORMS = [
    (year, owner) => `™ & © ${year} ${owner}`,
    (year, owner) => `© ${year} ${owner}`,
    (year, owner) => `${owner} ${year}`,
    (year, owner) => `™ & © ${year} ${owner}. Not for sale.`,
    () => 'Not for sale',
    () => 'NOT FOR SALE',
    () => 'Proxy — not legal for sanctioned play',
    () => 'Playtest card — not for sale',
    () => 'Custom card. Not affiliated with Wizards of the Coast.',
    (year, owner) => `Fan-made by ${owner}, ${year}`
];
// Footnotes ("vorthos" text): a character's pronouns, or an extra legal line.
const PRONOUNS = ['she/her', 'he/him', 'they/them', 'she/they', 'he/they', 'it/its', 'xe/xem', 'any pronouns',
    'she/her/hers', 'he/him/his', 'they/them/theirs', 'ze/hir'];
const FOOTNOTE_LEGAL = [
    () => 'Not for sale',
    () => 'Playtest card',
    () => 'Proxy',
    () => 'Not tournament legal',
    () => 'Not legal in sanctioned play',
    () => 'Fan-made content',
    (year, owner) => `© ${year} ${owner}`,
    (year, owner) => `Art © ${owner}`,
    () => 'Unofficial Fan Content permitted under the Fan Content Policy.'
];

// Shares of cards given each field, among those whose template shows it.
// Every card shows a number (typed at this rate, else Card Magician's
// automatic one), a set code and an illustrator.
export const RATES = {
    number: 0.85,
    language: 0.15,
    designer: 0.4,
    footnote: 0.15,
    legalText: 0.4,
    rarityAfter: 0.3
};
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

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

function between(low, high, random) {
    return low + Math.floor(random() * (high - low + 1));
}

const pad = (value, width) => String(value).padStart(width, '0');

// Collector numbers as people type them: plain, padded, out of a set size,
// with a variant letter or star.
const NUMBER_FORMATS = [
    [(n) => String(n), 3],
    [(n) => pad(n, 4), 1.5],
    [(n, total) => `${pad(n, 3)}/${pad(total, 3)}`, 2],
    [(n, total) => `${pad(n, 3)} / ${pad(total, 3)}`, 1],
    [(n, total) => `${n}/${total}`, 1],
    [(n) => `${n}★`, 0.4],
    [(n) => `${n}s`, 0.3],
    [(n) => `P${pad(n, 2)}`, 0.3],
    [() => 'TEST', 0.2]
];

function collectorNumber(random) {
    const total = between(20, 400, random);
    // Low numbers are as common as high ones in a set; skew toward small sets.
    const n = between(1, total, random);
    const weights = NUMBER_FORMATS.reduce((sum, [, weight]) => sum + weight, 0);
    let target = random() * weights;
    for (const [format, weight] of NUMBER_FORMATS) {
        target -= weight;
        if (target < 0) return format(n, total);
    }
    return String(n);
}

function legalText(random, names) {
    const owner = random() < 0.6 ? pick(OWNERS, random) : pick(names, random);
    return pick(LEGAL_FORMS, random)(between(1993, 2027, random), owner);
}

function footnote(random, names) {
    if (random() < 0.6) return pick(PRONOUNS, random);
    return pick(FOOTNOTE_LEGAL, random)(between(1993, 2027, random), pick(names, random));
}

// A set code for a design without one: two to five capitals, sometimes a digit.
function setCode(random) {
    const length = between(2, 5, random);
    const code = Array.from({ length }, () => pick(LETTERS, random)).join('');
    return random() < 0.15 ? `${code.slice(0, -1)}${between(1, 9, random)}` : code;
}

/**
 * Footer fields for one card's faces, by field id, and its project settings.
 * @param {object} card - A converted card ({front, back?}).
 * @param {string} key - What the card's choices are drawn from (seed and design).
 * @param {string[]} names - People to credit as designers and owners.
 */
export function footerFields(card, key, names) {
    const random = stream(`footer:${key}`);
    const fields = {};
    const credits = names.length ? names : OWNERS;
    if (random() < RATES.number) fields.collectorNumber = collectorNumber(random);
    if (random() < RATES.language) fields.language = pick(LANGUAGES, random);
    if (names.length && random() < RATES.designer) fields.designer = pick(names, random);
    if (random() < RATES.footnote) fields.footnote = footnote(random, credits);
    if (random() < RATES.legalText) fields.legalText = legalText(random, credits);
    // Filled only where the design has none.
    const fallback = { setCode: setCode(random), illustrator: pick(credits, random) };
    const project = random() < RATES.rarityAfter ? { rarityOrder: 'after' } : {};
    return { fields, fallback, project };
}

function shows(template, field) {
    return SCHEMA.templates[template]?.form.includes(field) ?? false;
}

/**
 * The card with footer fields on the faces whose template shows them, and
 * the project settings it renders with.
 * @returns {{card: object, project: object}}
 */
export function withFooter(card, designId, seed, names, rate = 1) {
    if (!rate || stream(`footer-rate:${seed}:${designId}`)() >= rate) return { card, project: {} };
    const { fields, fallback, project } = footerFields(card, `${seed}:${designId}`, names);
    const result = structuredClone(card);
    for (const faceKey of ['front', 'back']) {
        const face = result[faceKey];
        if (!face?.template) continue;
        for (const [field, value] of Object.entries(fallback)) {
            if (shows(face.template, field) && !String(face[field] ?? '').trim()) face[field] = value;
        }
        for (const [field, value] of Object.entries(fields)) {
            if (!shows(face.template, field)) continue;
            // A double-faced card's faces share a number, as a and b.
            face[field] = field === 'collectorNumber' && result.back && /^\d+$/.test(value)
                ? `${value}${faceKey === 'front' ? 'a' : 'b'}` : value;
        }
    }
    return { card: result, project };
}

/** Names to credit, from the designs' illustrators and EggHub designers. */
export function creditNames(designs) {
    const names = new Set();
    for (const design of designs) {
        for (const face of [design.card.front, design.card.back]) {
            const name = String(face?.illustrator ?? '').trim();
            if (name && name.length <= 40) names.add(name);
        }
        const designer = String(design.designer ?? '').trim();
        if (designer && designer.length <= 40 && !/[!;:]/.test(designer)) names.add(designer);
    }
    return [...names].sort();
}
