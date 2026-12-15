#!/usr/bin/env node
// Freezes the assignment of EggHub sets to splits.
//
//   node harness/splits/freeze.js --version egghub-v1
//
// Refuses to overwrite an existing split file: a frozen split never changes.
// To split sets added to EggHub later, freeze a new version.
import { access, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { FRACTIONS, SPLITS, hashSplit } from './split.js';

const { values } = parseArgs({
    options: {
        version: { type: 'string', default: 'egghub-v1' },
        egghub: { type: 'string', default: path.join(os.homedir(), 'git/aether-index/data/egghub') }
    }
});

async function* setFiles(directory, root = directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) yield* setFiles(entryPath, root);
        if (entry.isFile() && entry.name.endsWith('.json')) yield path.relative(root, entryPath);
    }
}

async function cardCount(file) {
    try {
        const set = JSON.parse(await readFile(file, 'utf8'));
        return Array.isArray(set?.cards) ? set.cards.length : 0;
    } catch {
        return 0;
    }
}

const output = path.join(import.meta.dirname, `${values.version}.json`);
if (await access(output).then(() => true, () => false))
    throw new Error(`${output} exists; a frozen split never changes`);

const sets = {};
const counts = Object.fromEntries(SPLITS.map(split => [split, { sets: 0, cards: 0 }]));
for await (const file of setFiles(values.egghub)) {
    const cards = await cardCount(path.join(values.egghub, file));
    if (!cards) continue;
    const split = hashSplit(file, values.version);
    sets[file] = split;
    counts[split].sets++;
    counts[split].cards += cards;
}
const frozen = {
    schema: 'mtgrr/egghub-split@1',
    version: values.version,
    salt: values.version,
    frozenAt: new Date().toISOString(),
    groupedBy: 'EggHub set file',
    fractions: FRACTIONS,
    counts,
    sets
};
await writeFile(output, `${JSON.stringify(frozen, null, 2)}\n`);
console.log(counts);
