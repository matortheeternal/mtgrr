#!/usr/bin/env node
// Scores a predictions file against a dataset split.
//
//   node eval/cli.js --dataset data/datasets/cm-m15-v1 --split val \
//       --predictions predictions.jsonl [--only-predicted] [--report report.json]
//
// Predictions are JSON lines {image, layout, template, fields, parts?, shared?}
// in answer-key form, where image is the index's image path. Only images with
// an answer key are scored (Card Magician's); images without a prediction
// count as errors unless --only-predicted scores just a subset.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { score } from './score.js';

const { values } = parseArgs({
    options: {
        dataset: { type: 'string' },
        split: { type: 'string', default: 'val' },
        predictions: { type: 'string' },
        'only-predicted': { type: 'boolean', default: false },
        report: { type: 'string' },
        failures: { type: 'string', default: '10' }
    }
});

async function readJsonLines(file) {
    return (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function percent(value) {
    return `${(value * 100).toFixed(value < 0.01 ? 3 : 2)}%`;
}

async function main() {
    if (!values.dataset || !values.predictions) throw new Error('--dataset and --predictions are required');
    const rows = (await readJsonLines(path.join(values.dataset, 'index', `${values.split}.jsonl`)))
        .filter(row => row.key);
    const predictions = new Map((await readJsonLines(values.predictions)).map(line => [line.image, line]));
    const scored = values['only-predicted'] ? rows.filter(row => predictions.has(row.image)) : rows;
    const report = { dataset: values.dataset, split: values.split, predictions: values.predictions, ...score(scored, predictions) };
    const reportFile = values.report ?? values.predictions.replace(/\.jsonl$/, '') + '.report.json';
    await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');

    console.log(`${report.images} images, ${report.imageErrors} with primary-field errors `
        + `(${report.errorsPer100} per 100), ${report.missing} missing, ${report.flavorErrors} with flavor errors, `
        + `${report.outOfScope} fields out of scope`);
    console.log(`Reading (text box, line structure ignored): ${report.reading.errors} images wrong, `
        + `character error rate ${percent(report.reading.characterErrorRate)}`);
    console.log('\nfield            errors   char error rate');
    for (const [field, info] of Object.entries(report.fields).sort((a, b) => b[1].errors - a[1].errors)) {
        const rate = info.characterErrorRate === undefined ? '' : percent(info.characterErrorRate);
        console.log(`${field.padEnd(16)} ${String(info.errors).padStart(6)}   ${rate}`);
    }
    console.log('\nlayout           images errors');
    for (const [layout, info] of Object.entries(report.layouts).sort()) {
        console.log(`${layout.padEnd(16)} ${String(info.images).padStart(6)} ${String(info.errors).padStart(6)}`);
    }
    for (const failure of report.failures.slice(0, parseInt(values.failures))) {
        console.log(`\n${failure.image}`);
        for (const field of failure.fields) {
            console.log(`  ${field.field}: ${JSON.stringify(field.expected).slice(0, 160)}\n`
                + `  ${' '.repeat(field.field.length)}  ${JSON.stringify(field.predicted).slice(0, 160)}`);
        }
    }
    console.log(`\nReport: ${reportFile}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
