// A pool of set symbols to stamp on rendered cards. Each pool directory holds
// .svg files (a Scryfall download, Set Icon Editor symbols copied from local
// projects, ...); a symbol's id is "<directory name>/<file stem>".
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from '../lib/hash.js';
import { normalizeSymbol } from './normalize.js';

// Symbols kept out of renders. They stay in the pool, so every other design
// keeps the symbol it had; a design that picks one of these picks again.
export const EXCLUDED = new Map([
    // A spider web of hairlines: the outline covers its fill, so its rarity
    // colour can't be seen (22 of 155 validation cards misread).
    ['scryfall/0bda7148d76716b7', 'hairline web hides the rarity fill']
]);

export async function loadSymbolPool(directories) {
    const pool = [];
    for (const directory of directories) {
        const files = (await readdir(directory)).filter(name => name.endsWith('.svg')).sort();
        if (!files.length) throw new Error(`No .svg symbols in ${directory}`);
        for (const file of files) {
            const source = await readFile(path.join(directory, file), 'utf8');
            pool.push({
                id: `${path.basename(directory)}/${path.basename(file, '.svg')}`,
                svg: normalizeSymbol(source)
            });
        }
    }
    return pool;
}

/** Picks a design's symbol; the same seed always gives a design the same one. */
export function pickSymbol(pool, designId, seed) {
    if (pool.every(symbol => EXCLUDED.has(symbol.id))) throw new Error('Every set symbol is excluded');
    for (let attempt = 0; ; attempt++) {
        const key = attempt ? `${seed}:symbol:${designId}:${attempt}` : `${seed}:symbol:${designId}`;
        const symbol = pool[parseInt(sha256(key).slice(0, 8), 16) % pool.length];
        if (!EXCLUDED.has(symbol.id)) return symbol;
    }
}
