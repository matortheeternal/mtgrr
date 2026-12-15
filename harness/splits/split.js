// Held-out splits. Designs are split by the EggHub set they come from, so a
// set's style and conventions are seen in one split only; art and set symbols
// are split by their own ids, so no val or test image reuses train art or a
// train symbol. The set assignment is frozen in a committed file (freeze.js)
// so sets added to EggHub later cannot move existing ones.
import { readFile } from 'node:fs/promises';
import { sha256 } from '../lib/hash.js';

export const SPLITS = ['train', 'val', 'test'];
export const FRACTIONS = { train: 0.8, val: 0.1, test: 0.1 };

/** The split of a key: the same salt always puts a key in the same split. */
export function hashSplit(key, salt) {
    const fraction = parseInt(sha256(`${salt}:${key}`).slice(0, 8), 16) / 2 ** 32;
    let total = 0;
    for (const split of SPLITS) {
        total += FRACTIONS[split];
        if (fraction < total) return split;
    }
    return SPLITS.at(-1);
}

export async function loadSetSplits(file) {
    const frozen = JSON.parse(await readFile(file, 'utf8'));
    if (frozen.schema !== 'mtgrr/egghub-split@1') throw new Error(`Not a split file: ${file}`);
    return frozen;
}

/**
 * Returns the split of an EggHub card's origin. Sets missing from the frozen
 * file (added to EggHub after it was frozen) are left out of every split.
 */
export function originSplitter(frozen) {
    return origin => frozen.sets[origin.file] ?? null;
}

/** Keeps the pool items whose id hashes into the split. */
export function poolSplit(pool, idOf, split, salt) {
    return pool.filter(item => hashSplit(idOf(item), salt) === split);
}

// A card's names, which a design in a later split must not repeat: reprints
// and revisions of a card across sets would otherwise leak its text. Token
// names ("Soldier") are shared by unrelated cards, so a token is keyed by its
// whole text instead.
function faces(card) {
    return [card.front, card.back, card.front?.top, card.front?.bottom, card.front?.adventure]
        .filter(Boolean);
}

function normalized(text) {
    return (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function leakKeys(design) {
    const keys = [];
    for (const face of faces(design.card)) {
        if (!face.name) continue;
        const key = design.layout === 'token'
            ? [face.name, face.superType, face.subType, face.rulesText].map(normalized).join('|')
            : normalized(face.name);
        if (key) keys.push(key);
    }
    return keys;
}
