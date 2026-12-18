// Renders one batch of designs: writes a project, exports it with Card
// Magician, and records which image and label belong to each design.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import CardMagicianApp from './app/CardMagicianApp.js';
import { writeProject } from './project/writeProject.js';
import { textOverflow } from './labels/overflow.js';
import { answerKeys, writeAnswers } from './answers/batchAnswers.js';

const OUTPUT_FOLDER = 'mtgrr';

function seconds(start) {
    return Math.round(performance.now() - start) / 1000;
}

async function readFailures(outputDirectory) {
    const files = await readdir(outputDirectory).catch(() => []);
    const failures = new Map();
    for (const file of files.filter(name => name.endsWith('.error.json'))) {
        const failure = JSON.parse(await readFile(path.join(outputDirectory, file), 'utf8'));
        failures.set(failure.card.baseName, failure);
    }
    return failures;
}

async function readLabels(outputDirectory) {
    const files = await readdir(outputDirectory).catch(() => []);
    const faces = new Map();
    for (const file of files.filter(name => name.endsWith('.json') && !name.endsWith('.error.json'))) {
        const label = JSON.parse(await readFile(path.join(outputDirectory, file), 'utf8'));
        const list = faces.get(label.card.baseName) ?? [];
        // A face drawn on an empty canvas has an empty image file.
        const empty = !label.image.width || !label.image.height;
        list.push({
            faceKey: label.card.faceKey, image: label.image.file, label: file,
            errors: empty ? [...(label.errors ?? []), 'empty image (0 x 0 canvas)'] : label.errors,
            overflow: textOverflow(label)
        });
        faces.set(label.card.baseName, list);
    }
    return faces;
}

// A card is flagged when Card Magician reported errors while rendering it
// (the image may be missing parts of the card), when text spilled out of its
// box, or when the text drawn on it disagrees with its answer key. Cards that
// failed to export are counted separately.
function describeCard(entry, faces, failures) {
    const failure = failures.get(entry.baseName);
    const cardFaces = faces.get(entry.baseName) ?? [];
    const errors = [
        ...(failure?.errors ?? []),
        ...cardFaces.flatMap(face => face.errors ?? [])
    ];
    return {
        baseName: entry.baseName,
        designId: entry.id,
        layout: entry.layout,
        origin: entry.origin,
        art: entry.art,
        symbol: entry.symbol?.id,
        faces: cardFaces.map(({ errors, ...face }) => face),
        renderError: failure?.error.message,
        errors: errors.length ? errors : undefined,
        overflow: cardFaces.some(face => face.overflow) || undefined
    };
}

// Records each face's answer-key check on the card, and returns the keys.
async function checkAnswers(directory, outputDirectory, cards, manaScribe) {
    const keys = await answerKeys({ batchDirectory: directory, outputDirectory, cards, manaScribe });
    const byImage = new Map(keys.map(key => [key.image, key]));
    for (const card of cards) {
        for (const face of card.faces) {
            const { check } = byImage.get(face.image);
            if (!check.ok) face.answerMismatches = check.mismatches.map(mismatch => mismatch.field);
        }
        if (card.faces.some(face => face.answerMismatches)) card.answerMismatch = true;
    }
    return keys;
}

export async function runBatch({ name, directory, entries, settings, manaScribe, log }) {
    const projectDirectory = path.join(directory, 'project');
    const outputDirectory = path.join(projectDirectory, 'dist', OUTPUT_FOLDER);
    const timings = {};
    let start = performance.now();
    const projectFile = await writeProject(projectDirectory, entries, settings.exportConfig);
    timings.writeProject = seconds(start);

    start = performance.now();
    const app = await CardMagicianApp.launch({
        root: settings.cardMagicianRoot,
        extensionsDir: settings.extensionsDir,
        imageCacheDir: settings.imageCacheDir,
        electronFlags: settings.electronFlags,
        projectFile
    });
    try {
        timings.launch = seconds(start);
        start = performance.now();
        await app.waitForProject(entries.length, settings.loadTimeoutMs);
        timings.load = seconds(start);
        start = performance.now();
        const cpuStart = await app.cpuSeconds();
        let reported = 0;
        await app.exportAll(settings.exportTimeoutMs, faces => {
            if (faces - reported < settings.progressEvery) return;
            reported = faces;
            log(`${name}: ${faces} faces`);
        });
        timings.export = seconds(start);
        const cpuEnd = await app.cpuSeconds();
        if (cpuStart !== null) timings.exportCpu = Math.round((cpuEnd - cpuStart) * 100) / 100;
    } finally {
        await app.close();
    }

    const faces = await readLabels(outputDirectory);
    const failures = await readFailures(outputDirectory);
    const cards = entries.map(entry => describeCard(entry, faces, failures));
    const keys = await checkAnswers(directory, outputDirectory, cards, manaScribe);
    await writeAnswers(directory, keys);
    const failed = cards.filter(card => card.renderError).map(card => card.baseName);
    const missing = cards.filter(card => !card.faces.length && !card.renderError)
        .map(card => card.baseName);
    const flagged = cards
        .filter(card => (card.errors || card.overflow || card.answerMismatch) && !card.renderError)
        .map(card => card.baseName);
    const faceCount = cards.reduce((total, card) => total + card.faces.length, 0);
    const manifest = {
        batch: name, timings, faceCount, failed, flagged, missing,
        appErrors: app.errors, outputDirectory: path.relative(directory, outputDirectory), cards
    };
    await writeFile(path.join(directory, 'batch.json'), JSON.stringify(manifest, null, 2));
    return {
        name, timings, faceCount,
        failed: failed.length, flagged: flagged.length, missing: missing.length,
        appErrors: app.errors.length
    };
}
