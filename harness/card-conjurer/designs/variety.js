// Card-level variety for Card Conjurer renders, as its users set it: the
// auto frame (Regular, extended art, Universes Beyond, etched, borderless,
// 8th and Seventh Edition, ...) and the collector information drawn at the
// bottom of the card, with the same choices as the Card Magician harness's
// footers (card-magician/project/footer.js).
import { sha256 } from '../../lib/hash.js';
import { footerFields } from '../../card-magician/project/footer.js';

// Auto frames by how often they are picked (creator/index.html #autoFrame).
export const FRAMES = [
    ['M15Regular-1', 8], ['M15RegularNew', 1], ['M15BoxTopper', 1], ['M15ExtendedArtShort', 1], ['UB', 1],
    ['Etched', 1], ['Borderless', 1], ['8th', 1], ['Seventh', 1], ['M15Eighth', 1]
];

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

/** The auto frame a design is drawn with: the Regular frame unless `rate` picks another. */
export function frameOf(key, rate) {
    const random = stream(`cc-frame:${key}`);
    return random() < rate ? weighted(FRAMES.slice(1), random) : FRAMES[0][0];
}

const RARITY_LETTERS = { common: 'C', uncommon: 'U', rare: 'R', mythic: 'M', special: 'S', land: 'L', token: 'T' };

/**
 * The collector information of one card: Card Conjurer's #info-* fields,
 * and whether it uses the newer style (rarity before the number).
 */
export function collectorInfo(design, key, names) {
    const { fields, fallback } = footerFields(design.card, key, names);
    const random = stream(`cc-info:${key}`);
    const front = design.card.front;
    return {
        number: fields.collectorNumber ?? String(1 + Math.floor(random() * 300)).padStart(3, '0'),
        rarity: RARITY_LETTERS[front.rarity] ?? 'C',
        set: String(front.setCode ?? '').trim() || fallback.setCode,
        language: fields.language ?? 'EN',
        artist: String(front.illustrator ?? '').trim() || fallback.illustrator,
        year: String(1993 + Math.floor(random() * 35)),
        note: fields.footnote ?? '',
        newStyle: random() < 0.5
    };
}
