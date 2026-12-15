// Reads card designs from downloaded EggHub (MSE Hub) set exports.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

async function* jsonFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) yield* jsonFiles(entryPath);
        if (entry.isFile() && entry.name.endsWith('.json')) yield entryPath;
    }
}

async function readSet(filePath) {
    try {
        const set = JSON.parse(await readFile(filePath, 'utf8'));
        return Array.isArray(set?.cards) ? set : null;
    } catch {
        return null;
    }
}

/**
 * Yields every card in every set export, with where it came from.
 */
export async function* readEgghubCards(root) {
    for await (const filePath of jsonFiles(root)) {
        const set = await readSet(filePath);
        if (!set) continue;
        const file = path.relative(root, filePath);
        for (const [index, card] of set.cards.entries())
            yield { origin: { source: 'egghub', file, index, set: card.set ?? null }, card };
    }
}

function field(card, name, suffix) {
    const value = card[`${name}${suffix}`];
    return value === undefined || value === null ? '' : String(value);
}

/**
 * Reads one face of an EggHub card. Second faces use the suffix "2".
 */
export function readFace(card, suffix = '') {
    return {
        name: field(card, 'card_name', suffix).trim(),
        cost: field(card, 'cost', suffix).trim(),
        type: field(card, 'type', suffix).trim(),
        rulesText: field(card, 'rules_text', suffix),
        specialText: field(card, 'special_text', suffix),
        color: field(card, 'color', suffix).trim(),
        flavorText: field(card, 'flavor_text', suffix),
        pt: field(card, 'pt', suffix).trim(),
        loyalty: field(card, 'loyalty', suffix).trim(),
        artist: field(card, 'artist', suffix).trim()
    };
}
