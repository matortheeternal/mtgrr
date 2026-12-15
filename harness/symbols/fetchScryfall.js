// Downloads the set symbol SVGs of canon Magic sets from Scryfall into a
// local symbol pool, with a manifest recording where each one came from.
//
// Usage: node harness/symbols/fetchScryfall.js [--out data/symbols/scryfall]
//
// Many sets share an icon (promos, tokens and supplements use their parent's),
// so the pool is de-duplicated by SVG content.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from '../lib/hash.js';

const SETS_URL = 'https://api.scryfall.com/sets';
const HEADERS = { 'User-Agent': 'mtgrr-harness/0.1', Accept: 'application/json' };
const DELAY_MS = 100;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchOk(url, headers = HEADERS) {
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response;
}

async function readManifest(file) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return { symbols: [] };
        throw error;
    }
}

async function main() {
    const { values } = parseArgs({
        options: { out: { type: 'string', default: 'data/symbols/scryfall' } }
    });
    const directory = path.resolve(values.out);
    await mkdir(directory, { recursive: true });
    const manifestFile = path.join(directory, 'manifest.json');
    const manifest = await readManifest(manifestFile);
    const byUri = new Map(manifest.symbols.flatMap(symbol => symbol.uris.map(uri => [uri, symbol])));

    const { data: sets } = await (await fetchOk(SETS_URL)).json();
    const symbolsById = new Map(manifest.symbols.map(symbol => [symbol.id, symbol]));
    for (const set of sets) {
        const uri = set.icon_svg_uri?.replace(/\?.*$/, '');
        if (!uri) continue;
        let symbol = byUri.get(uri);
        if (!symbol) {
            await sleep(DELAY_MS);
            const svg = await (await fetchOk(uri, { 'User-Agent': HEADERS['User-Agent'] })).text();
            const id = sha256(svg).slice(0, 16);
            symbol = symbolsById.get(id);
            if (!symbol) {
                symbol = { id, file: `${id}.svg`, uris: [], sets: [] };
                symbolsById.set(id, symbol);
                await writeFile(path.join(directory, symbol.file), svg);
            }
            symbol.uris.push(uri);
            byUri.set(uri, symbol);
        }
        if (!symbol.sets.some(entry => entry.code === set.code))
            symbol.sets.push({ code: set.code, name: set.name, type: set.set_type });
    }
    const result = {
        source: 'scryfall',
        fetchedAt: new Date().toISOString(),
        symbols: [...symbolsById.values()].sort((a, b) => a.id.localeCompare(b.id))
    };
    await writeFile(manifestFile, JSON.stringify(result, null, 2));
    console.log(`${sets.length} sets, ${result.symbols.length} distinct symbols in ${directory}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
