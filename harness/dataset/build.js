#!/usr/bin/env node
// Indexes a dataset rendered as one harness run per split:
//
//   <dataset>/runs/{train,val,test}/run.json   (harness/card-magician/cli.js --split)
//   node harness/dataset/build.js <dataset>
//
// Writes <dataset>/index/<split>.jsonl, one line per face image: the image and
// label paths (relative to the dataset) and the image's answer key. A card is
// left out with all its faces when it failed, is missing a face, was flagged
// (render errors, overflowing text, an answer key that disagrees with what
// was drawn) or rendered no image. <dataset>/dataset.json records what was
// left out and why, and the provenance of every split.
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { sha256File } from '../lib/hash.js';
import { SPLITS } from '../splits/split.js';
import { ANSWERS_FILE } from '../card-magician/answers/batchAnswers.js';

const run = promisify(execFile);

async function readJson(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}

async function readJsonLines(file) {
    const text = await readFile(file, 'utf8');
    return text.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function increment(counts, key, amount = 1) {
    counts[key] = (counts[key] ?? 0) + amount;
}

// Why a card is left out, or null to keep it.
function exclusion(card) {
    if (card.renderError) return 'render-error';
    if (!card.faces.length) return 'missing';
    if (card.errors) return 'app-errors';
    if (card.overflow) return 'overflow';
    if (card.answerMismatch) return 'answer-mismatch';
    return null;
}

async function indexSplit(datasetDirectory, split) {
    const runDirectory = path.join(datasetDirectory, 'runs', split);
    const runManifest = await readJson(path.join(runDirectory, 'run.json'));
    if (runManifest.split?.name !== split)
        throw new Error(`${runDirectory} was not rendered as the ${split} split`);
    const lines = [];
    const stats = { designs: 0, faces: 0, layouts: {}, excluded: {}, excludedFaces: 0 };
    const batchesDirectory = path.join(runDirectory, 'batches');
    for (const batchName of (await readdir(batchesDirectory)).sort()) {
        const batchDirectory = path.join(batchesDirectory, batchName);
        const batch = await readJson(path.join(batchDirectory, 'batch.json'));
        const keys = new Map((await readJsonLines(path.join(batchDirectory, ANSWERS_FILE)))
            .map(key => [key.image, key]));
        const outputDirectory = path.join(batchDirectory, batch.outputDirectory);
        for (const card of batch.cards) {
            const reason = exclusion(card);
            if (reason) {
                increment(stats.excluded, reason);
                stats.excludedFaces += card.faces.length;
                continue;
            }
            stats.designs++;
            for (const face of card.faces) {
                const key = keys.get(face.image);
                if (!key) throw new Error(`${batchName}: no answer key for ${face.image}`);
                stats.faces++;
                increment(stats.layouts, key.layout);
                lines.push({
                    split,
                    image: path.relative(datasetDirectory, path.join(outputDirectory, face.image)),
                    label: path.relative(datasetDirectory, path.join(outputDirectory, face.label)),
                    origin: card.origin,
                    symbol: card.symbol ?? null,
                    art: card.art ?? null,
                    key
                });
            }
        }
    }
    const indexFile = path.join(datasetDirectory, 'index', `${split}.jsonl`);
    await writeFile(indexFile, lines.map(line => JSON.stringify(line)).join('\n') + '\n');
    const { batches, ...runInfo } = runManifest;
    return {
        index: path.relative(datasetDirectory, indexFile),
        indexSha256: await sha256File(indexFile),
        ...stats,
        run: { ...runInfo, batches: batches.length }
    };
}

async function harnessProvenance() {
    const root = path.resolve(import.meta.dirname, '../..');
    const git = async args => (await run('git', ['-C', root, ...args])).stdout.trim();
    const status = await git(['status', '--porcelain']);
    return { commit: await git(['rev-parse', 'HEAD']), dirty: status ? status.split('\n') : [] };
}

async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: { 'build-note': { type: 'string' } }
    });
    if (positionals.length !== 1)
        throw new Error('Usage: node harness/dataset/build.js <dataset directory> [--build-note <why mixed builds are acceptable>]');
    const datasetDirectory = path.resolve(positionals[0]);
    await mkdir(path.join(datasetDirectory, 'index'), { recursive: true });
    const splits = {};
    for (const split of SPLITS) splits[split] = await indexSplit(datasetDirectory, split);
    const splitFiles = new Set(Object.values(splits).map(info => info.run.split.file));
    if (splitFiles.size !== 1) throw new Error(`Splits come from different split files: ${[...splitFiles]}`);
    const [splitFile] = splitFiles;
    // Splits should come from one clean Card Magician build. Mixed builds are
    // accepted only with a note saying why they do not change the images.
    const builds = new Set(Object.values(splits).map(({ run: info }) => {
        const { commit, dirty, fonts } = info.cardMagician;
        return JSON.stringify({ commit, dirty, fonts, changed: Boolean(info.cardMagicianAfter) });
    }));
    const [firstBuild] = builds;
    const singleCleanBuild = builds.size === 1 && !JSON.parse(firstBuild).changed && !JSON.parse(firstBuild).dirty.length;
    if (!singleCleanBuild && !values['build-note'])
        throw new Error('Splits were not all rendered from one clean Card Magician build (see each run.json); '
            + 'pass --build-note to accept them');
    const dataset = {
        schema: 'mtgrr/dataset@1',
        name: path.basename(datasetDirectory),
        builtAt: new Date().toISOString(),
        renderer: 'card-magician/M15',
        answerKeySchema: (await readJsonLines(path.join(datasetDirectory, splits.train.index)))[0]?.key.schema,
        split: {
            version: splits.train.run.split.version,
            file: splitFile,
            sha256: await sha256File(splitFile)
        },
        harness: await harnessProvenance(),
        cardMagician: singleCleanBuild
            ? { singleCleanBuild, commit: JSON.parse(firstBuild).commit }
            : { singleCleanBuild, note: values['build-note'], perSplit: 'splits.<split>.run.cardMagician' },
        splits
    };
    await writeFile(path.join(datasetDirectory, 'dataset.json'), JSON.stringify(dataset, null, 2) + '\n');
    for (const [split, info] of Object.entries(splits)) {
        console.log(`${split}: ${info.designs} designs, ${info.faces} faces; excluded ${JSON.stringify(info.excluded)}`);
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
