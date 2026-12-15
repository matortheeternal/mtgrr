#!/usr/bin/env node
// Generates labeled card images by rendering EggHub designs with Card Magician.
//
//   node harness/card-magician/cli.js --count 100 --out data/card-magician
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { cardMagicianProvenance, staleBuildWarnings } from './app/provenance.js';
import { prepareExtensions } from './app/extensions.js';
import { readEgghubCards } from './designs/egghub.js';
import M15Converter from './designs/m15.js';
import { sampleDesigns } from './designs/sample.js';
import SymbolNormalizer, { loadManaScribe } from './designs/symbols.js';
import { listArt, pickArtSlots } from './project/art.js';
import { loadSymbolPool, pickSymbol } from '../symbols/pool.js';
import { runBatch } from './runBatch.js';

const home = os.homedir();
const options = {
    count: { type: 'string', default: '20' },
    seed: { type: 'string', default: 'mtgrr' },
    'batch-size': { type: 'string', default: '500' },
    workers: { type: 'string', default: '1' },
    layouts: { type: 'string' },
    out: { type: 'string', default: 'data/card-magician' },
    name: { type: 'string' },
    egghub: { type: 'string', default: path.join(home, 'git/aether-index/data/egghub') },
    art: { type: 'string', default: path.join(home, 'git/aether-index/data/scryfall/art') },
    symbols: { type: 'string', default: 'data/symbols/scryfall,data/symbols/local' },
    'card-magician': { type: 'string', default: path.join(home, 'git/card-magician') },
    'image-type': { type: 'string', default: 'jpg' },
    quality: { type: 'string', default: '0.92' },
    scale: { type: 'string', default: '2' },
    help: { type: 'boolean', short: 'h' }
};

// "--layouts walker,saga" keeps only designs converted to those layouts.
function layoutFilter(list) {
    if (!list) return () => true;
    const names = new Set(list.split(',').map(name => name.trim()));
    return layout => names.has(layout);
}

function log(message) {
    console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function chunk(items, size) {
    const chunks = [];
    for (let index = 0; index < items.length; index += size)
        chunks.push(items.slice(index, index + size));
    return chunks;
}

async function runPool(tasks, workers) {
    const results = [];
    let next = 0;
    async function worker() {
        while (next < tasks.length) {
            const index = next++;
            results[index] = await tasks[index]();
        }
    }
    await Promise.all(Array.from({ length: Math.min(workers, tasks.length) }, worker));
    return results;
}

function printHelp() {
    console.log('Usage: node harness/card-magician/cli.js [options]\n');
    for (const [name, option] of Object.entries(options)) {
        const value = option.default === undefined ? '' : ` (default: ${option.default})`;
        console.log(`  --${name}${value}`);
    }
}

async function main() {
    const { values } = parseArgs({ options });
    if (values.help) return printHelp();
    const runName = values.name ?? new Date().toISOString().replace(/[:.]/g, '-');
    const runDirectory = path.resolve(values.out, runName);
    const cardMagicianRoot = path.resolve(values['card-magician']);
    const startedAt = new Date().toISOString();
    const wallStart = performance.now();

    const provenance = await cardMagicianProvenance(cardMagicianRoot);
    const warnings = staleBuildWarnings(provenance);
    for (const warning of warnings) log(`warning: ${warning}`);

    log('Sampling designs from EggHub');
    const manaScribe = await loadManaScribe(cardMagicianRoot);
    const converter = new M15Converter(new SymbolNormalizer(manaScribe));
    const { designs, stats } = await sampleDesigns({
        cards: readEgghubCards(values.egghub),
        converter,
        count: parseInt(values.count),
        seed: values.seed,
        acceptLayout: layoutFilter(values.layouts)
    });
    log(`Scanned ${stats.scanned}, accepted ${stats.accepted}, sampled ${designs.length}`);

    const artPool = await listArt(values.art);
    const symbolPool = await loadSymbolPool(values.symbols.split(',').map(directory => path.resolve(directory)));
    log(`${artPool.length} art images, ${symbolPool.length} set symbols`);
    const entries = designs.map(design => ({
        ...design,
        art: pickArtSlots(artPool, design, values.seed),
        symbol: pickSymbol(symbolPool, design.id, values.seed)
    }));

    await mkdir(runDirectory, { recursive: true });
    const extensionsDir = await prepareExtensions(
        cardMagicianRoot, path.join(runDirectory, 'runtime', 'extensions')
    );
    const settings = {
        cardMagicianRoot,
        extensionsDir,
        exportConfig: {
            imageType: values['image-type'], quality: values.quality, scale: values.scale
        },
        loadTimeoutMs: 10 * 60 * 1000,
        exportTimeoutMs: 6 * 60 * 60 * 1000,
        progressEvery: 100
    };

    const batches = chunk(entries, parseInt(values['batch-size']));
    const renderStart = performance.now();
    const results = await runPool(batches.map((batchEntries, index) => async () => {
        const name = `batch-${String(index).padStart(4, '0')}`;
        log(`${name}: rendering ${batchEntries.length} designs`);
        try {
            const result = await runBatch({
                name, directory: path.join(runDirectory, 'batches', name),
                entries: batchEntries, settings, manaScribe, log
            });
            log(`${name}: ${result.faceCount} faces, ${result.failed} failed, ${result.flagged} flagged, ${result.missing} missing, `
                + `${result.appErrors} app errors, export ${result.timings.export}s`);
            return result;
        } catch (error) {
            log(`${name}: failed: ${error.stack}`);
            return { name, error: error.message, faceCount: 0 };
        }
    }), parseInt(values.workers));
    const renderSeconds = (performance.now() - renderStart) / 1000;

    const faces = results.reduce((total, result) => total + result.faceCount, 0);
    const sum = key => results.reduce((total, result) => total + (result[key] ?? 0), 0);
    const manifest = {
        schema: 'mtgrr/card-magician-run@1',
        startedAt,
        settings: {
            ...values, cardMagicianRoot, extensionsDir: path.relative(runDirectory, extensionsDir)
        },
        cardMagician: provenance,
        warnings,
        sample: stats,
        batches: results,
        totals: {
            designs: entries.length,
            faces,
            failedCards: sum('failed'),
            flaggedCards: sum('flagged'),
            missingCards: sum('missing'),
            failedBatches: results.filter(result => result.error).length,
            renderSeconds: Math.round(renderSeconds * 10) / 10,
            facesPerSecond: Math.round(faces / renderSeconds * 100) / 100,
            wallSeconds: Math.round((performance.now() - wallStart) / 100) / 10
        }
    };
    await writeFile(path.join(runDirectory, 'run.json'), JSON.stringify(manifest, null, 2));
    const { failedCards, flaggedCards, missingCards, failedBatches } = manifest.totals;
    log(`Cards: ${failedCards} failed, ${flaggedCards} flagged, ${missingCards} missing; `
        + `${failedBatches} batches failed`);
    log(`Done: ${faces} faces in ${manifest.totals.renderSeconds}s `
        + `(${manifest.totals.facesPerSecond} faces/s). Manifest: ${path.join(runDirectory, 'run.json')}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
