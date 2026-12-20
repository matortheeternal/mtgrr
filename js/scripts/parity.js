import { isDeepStrictEqual, parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { CardReader } from '../src/index.js';

const { values } = parseArgs({
    options: {
        models: { type: 'string' },
        images: { type: 'string' },
        fixtures: { type: 'string' },
        expected: { type: 'string' },
        out: { type: 'string' },
        provider: { type: 'string', default: 'cpu' }
    }
});

function readList(file) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    return lines.map(line => line.trim()).filter(Boolean);
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function withoutImage(record) {
    const rest = { ...record };
    delete rest.image;
    return JSON.parse(JSON.stringify(rest));
}

function differences(want, got) {
    const keys = new Set([...Object.keys(want), ...Object.keys(got)]);
    return [...keys].filter(key => !isDeepStrictEqual(want[key], got[key]));
}

function fixtureCases(dir) {
    const index = readJson(path.join(dir, 'index.json'));
    return index.cards.map(card => ({
        image: card.image,
        want: readJson(path.join(dir, card.folder, 'steps.json')).result
    }));
}

function listCases() {
    const images = readList(values.images).map(image => path.resolve(image));
    const expected = values.expected ? readList(values.expected).map(JSON.parse) : [];
    return images.map((image, index) => ({ image, want: expected[index] }));
}

function report(entry, record) {
    const want = withoutImage(entry.want);
    const got = withoutImage(record);
    if (isDeepStrictEqual(want, got)) return true;
    const fields = differences(want, got);
    console.log(`${path.basename(entry.image)}: ${fields.join(', ')}`);
    for (const field of fields) {
        console.log(`  want ${JSON.stringify(want[field])}`);
        console.log(`  got  ${JSON.stringify(got[field])}`);
    }
    return false;
}

const cases = values.fixtures ? fixtureCases(values.fixtures) : listCases();
const providers = values.provider === 'webgpu' ? ['webgpu', 'cpu'] : ['cpu'];
const settings = { models: values.models, executionProviders: providers };
const reader = await CardReader.load(settings);
await reader.read(cases[0].image);
const records = [];
let total = 0;
for (const entry of cases) {
    const start = performance.now();
    records.push(await reader.read(entry.image));
    total += performance.now() - start;
}
await reader.dispose();
if (values.out) {
    const lines = records.map(record => JSON.stringify(record));
    fs.writeFileSync(values.out, lines.join('\n') + '\n');
}
const compared = cases.filter(entry => entry.want);
const same = cases.filter((entry, index) => entry.want && report(entry, records[index]));
console.log(JSON.stringify({
    provider: values.provider,
    images: cases.length,
    same: same.length,
    compared: compared.length,
    perCard: (total / cases.length).toFixed(1)
}));
