// A pool of set symbols to stamp on rendered cards. Each pool directory holds
// .svg files (a Scryfall download, Set Icon Editor symbols copied from local
// projects, ...); a symbol's id is "<directory name>/<file stem>".
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from '../lib/hash.js';
import { normalizeSymbol } from './normalize.js';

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
    const index = parseInt(sha256(`${seed}:symbol:${designId}`).slice(0, 8), 16) % pool.length;
    return pool[index];
}
