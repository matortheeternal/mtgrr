// Fills the footer of some cards as designers fill theirs in Card Magician:
// collector numbers in the formats people type, set codes, languages,
// designer credits, footnotes and legal lines.
//
// The harness project leaves the footer to Card Magician's defaults (an
// automatic card code, "EN", no designer, no legal text), so without this
// every footer reads alike. A card sets only fields its template's form shows
// (a Classic footer has no designer or language). Where the rarity character
// sits (before or after the collector number) is a project setting; the
// label exporter applies it per card (card.mtgrr.project).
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
const FOOTNOTES = [
    (n, m) => `v${n}.${m}`,
    n => `v${n}`,
    n => `Playtest #${n}`,
    n => `Draft ${n}`,
    () => 'Promo',
    () => 'Prerelease',
    () => 'Not legal in Commander',
    () => 'Alternate art',
    (n, m, name) => `Design: ${name}`,
    (n, m, name) => `Thanks to ${name}`,
    (n, m, name, year) => `${year} Holiday Gift`,
    n => `${n} of 100`
];

// Shares of cards given each field, among those whose template shows it.
export const RATES = {
    number: 0.65,
    setCode: { blank: 0.08 },
    language: 0.15,
    illustrator: { blank: 0.05 },
    designer: 0.3,
    footnote: 0.1,
    legalText: 0.35,
    rarityAfter: 0.3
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
    return pick(FOOTNOTES, random)(between(1, 12, random), between(0, 9, random), pick(names, random), between(1993, 2027, random));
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
    if (random() < RATES.number) fields.collectorNumber = collectorNumber(random);
    if (random() < RATES.setCode.blank) fields.setCode = '';
    if (random() < RATES.language) fields.language = pick(LANGUAGES, random);
    if (random() < RATES.illustrator.blank) fields.illustrator = '';
    if (names.length && random() < RATES.designer) fields.designer = pick(names, random);
    if (names.length && random() < RATES.footnote) fields.footnote = footnote(random, names);
    if (random() < RATES.legalText) fields.legalText = legalText(random, names.length ? names : OWNERS);
    const project = random() < RATES.rarityAfter ? { rarityOrder: 'after' } : {};
    return { fields, project };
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
    const { fields, project } = footerFields(card, `${seed}:${designId}`, names);
    const result = structuredClone(card);
    for (const faceKey of ['front', 'back']) {
        const face = result[faceKey];
        if (!face?.template) continue;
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
