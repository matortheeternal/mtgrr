#!/usr/bin/env node
// Writes the text lines of a dataset split, from its render labels, to
// <dataset>/lines/<split>.jsonl: one line per text line with the image, its
// region, the drawn text, and the line's rectangle and transform.
//
//   node harness/dataset/extractLines.js <dataset> [split...]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { labelLines } from '../card-magician/labels/lines.js';

const [datasetDirectory, ...requested] = process.argv.slice(2);
if (!datasetDirectory) throw new Error('Usage: node harness/dataset/extractLines.js <dataset> [split...]');
const splits = requested.length ? requested : ['train', 'val', 'test'];

await mkdir(path.join(datasetDirectory, 'lines'), { recursive: true });
for (const split of splits) {
    const rows = (await readFile(path.join(datasetDirectory, 'index', `${split}.jsonl`), 'utf8'))
        .split('\n').filter(Boolean).map(line => JSON.parse(line));
    const output = [];
    for (const row of rows) {
        const label = JSON.parse(await readFile(path.join(datasetDirectory, row.label), 'utf8'));
        for (const line of labelLines(label)) {
            output.push(JSON.stringify({ image: row.image, layout: row.key.layout, template: row.key.template, ...line }));
        }
    }
    await writeFile(path.join(datasetDirectory, 'lines', `${split}.jsonl`), output.join('\n') + '\n');
    console.log(`${split}: ${rows.length} images, ${output.length} lines`);
}
