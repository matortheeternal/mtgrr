#!/usr/bin/env node
// Runs card-glyph-poc on a sample of a split's main-layout images and writes
// predictions for eval/cli.js.
//
//   node eval/baselines/glyphPoc.js --dataset <dir> --split test --count 200 --out poc.jsonl
//
// The POC reads only name, mana cost, type line, the text box and P/T on
// magic/M15/Main cards. The other fields (layout, template, rarity, color
// indicator, loyalty) are copied from the key, so the score measures the
// POC's own fields only.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
    options: {
        dataset: { type: 'string' },
        split: { type: 'string', default: 'test' },
        count: { type: 'string', default: '200' },
        seed: { type: 'string', default: 'glyph-poc' },
        poc: { type: 'string', default: path.join(os.homedir(), 'git/card-glyph-poc') },
        out: { type: 'string' }
    }
});

function hash(text) {
    return createHash('sha256').update(text).digest('hex');
}

function powerToughness(stats) {
    const match = /^\s*([^/]*)\/(.*?)\s*$/.exec(stats ?? '');
    return match ? { power: match[1].trim() || null, toughness: match[2].trim() || null } : { power: null, toughness: null };
}

const rows = (await readFile(path.join(values.dataset, 'index', `${values.split}.jsonl`), 'utf8'))
    .split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(row => row.key.layout === 'main' && row.key.template === 'magic/M15/Main')
    .sort((a, b) => hash(`${values.seed}:${a.image}`).localeCompare(hash(`${values.seed}:${b.image}`)))
    .slice(0, parseInt(values.count));

const { Pipeline } = await import(path.join(values.poc, 'src/pipeline.js'));
const pipeline = await Pipeline.create();
const lines = [];
const times = [];
for (const [index, row] of rows.entries()) {
    const start = performance.now();
    const result = await pipeline.recognize(path.join(values.dataset, row.image));
    times.push(performance.now() - start);
    const fields = result.fields ?? {};
    lines.push({
        image: row.image,
        layout: row.key.layout,
        template: row.key.template,
        fields: {
            ...row.key.fields,
            name: fields.name ?? null,
            manaCost: fields.manaCost ?? null,
            typeLine: fields.typeLine ?? null,
            // The POC reads the whole text box, flavor included, as rules text.
            rulesText: fields.rulesText ?? null,
            flavorText: null,
            ...powerToughness(fields.stats)
        },
        poc: { status: result.status, ms: Math.round(times.at(-1)) }
    });
    if ((index + 1) % 25 === 0) console.log(`${index + 1}/${rows.length}`);
}
await writeFile(values.out, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
times.sort((a, b) => a - b);
console.log(`median ${Math.round(times[times.length >> 1])} ms, p95 ${Math.round(times[Math.floor(times.length * 0.95)])} ms`);
