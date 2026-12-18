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
import CardMagicianConverter, { parseTemplates } from './designs/templates.js';
import { sampleDesigns } from './designs/sample.js';
import SymbolNormalizer, { loadManaScribe } from './designs/symbols.js';
import { listArt, pickArtSlots } from './project/art.js';
import { withWatermarks } from './project/watermarks.js';
import { coloredSymbols, postTextPool, withPhyrexian, withSagaPostText } from './designs/variants.js';
import { withOptions } from './project/options.js';
import { creditNames, withFooter } from './project/footer.js';
import { stampProject } from './project/stamps.js';
import { loadSymbolPool, pickSymbol } from '../symbols/pool.js';
import { runBatch } from './runBatch.js';
import { SPLITS, leakKeys, loadSetSplits, originSplitter, poolSplit } from '../splits/split.js';

const home = os.homedir();
const options = {
    count: { type: 'string', default: '20' },
    seed: { type: 'string', default: 'mtgrr' },
    'batch-size': { type: 'string', default: '500' },
    workers: { type: 'string', default: '1' },
    layouts: { type: 'string' },
    // Templates to render: ids ("Classic/Main") or presets (m15, classic,
    // m20, spotlight, all; held-out templates only by name or "held-out").
    // Each design goes to one of them that can show it.
    templates: { type: 'string', default: 'm15' },
    // A held-out split (train, val or test) of the frozen --splits file:
    // designs, art and set symbols all come from that split only.
    split: { type: 'string' },
    splits: { type: 'string', default: path.join(import.meta.dirname, '../splits/egghub-v1.json') },
    'balance-layouts': { type: 'boolean', default: false },
    // Keeps only designs whose converted card JSON matches this regular
    // expression, to render more of what is rare (e.g. "û|\\{H/").
    'text-pattern': { type: 'string' },
    // The share of designs whose colored mana symbols all become Phyrexian
    // ones of random colors, and the fewest colored symbols a design needs to
    // be sampled (designs/variants.js).
    phyrexian: { type: 'string', default: '0' },
    'min-colored': { type: 'string', default: '0' },
    // The share of saga creature faces without text after their chapters
    // given a short paragraph from other designs as postText.
    'saga-post-text': { type: 'string', default: '0' },
    // The share of M15 Main faces given a random watermark (0 to 1).
    watermarks: { type: 'string', default: '0' },
    // The share of faces given one to three template options (frame, art
    // size, border, stamp, ...), and the share given text-fit options (chop,
    // maximum font size, centering), 0 to 1.
    // Defaults are the big training's (2026-12-17): text fit is left to
    // Card Magician's own fitting.
    options: { type: 'string', default: '0.2' },
    'text-fit': { type: 'string', default: '0' },
    // The share of cards whose footer is filled in (collector number, set
    // code, language, illustrator, designer, footnote, legal text), 0 to 1.
    footers: { type: 'string', default: '1' },
    // Renders even when Card Magician has uncommitted changes, which then
    // cannot be reproduced from the recorded commit.
    'allow-dirty': { type: 'boolean', default: false },
    // Folder for Card Magician's cache of the frame images it composites
    // (ImageOps). Each commit caches in <folder>/<commit>, shared by all
    // workers and by later runs of that commit (default folder:
    // <out>/image-cache). A build with uncommitted changes gets a cache of its
    // own in the run directory. "none" gives each process an empty cache.
    'image-cache': { type: 'string' },
    // Extra Chromium/Electron switches for every Card Magician process,
    // separated by spaces (e.g. "--disable-gpu").
    'electron-flags': { type: 'string', default: '' },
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

function textFilter(pattern) {
    const expression = new RegExp(pattern, 'u');
    return card => expression.test(JSON.stringify(card));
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

// The cache is keyed by the operation that made each image, not by the assets
// it read, so it is only shared between runs of the same committed build.
function imageCacheDirectory(values, provenance, runDirectory) {
    const option = values['image-cache'];
    if (option === 'none') return null;
    if (provenance.dirty.length) return path.join(runDirectory, 'image-cache');
    return path.resolve(option ?? path.join(values.out, 'image-cache'), provenance.commit);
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
    if (provenance.dirty.length && !values['allow-dirty'])
        throw new Error(`Card Magician has uncommitted changes (${provenance.dirty.length} files); commit them or pass --allow-dirty`);

    const split = values.split ?? null;
    if (split && !SPLITS.includes(split)) throw new Error(`--split must be one of ${SPLITS.join(', ')}`);
    const setSplits = split ? await loadSetSplits(path.resolve(values.splits)) : null;

    log(`Sampling designs from EggHub${split ? ` (${split} split of ${setSplits.version})` : ''}`);
    const manaScribe = await loadManaScribe(cardMagicianRoot);
    const templates = parseTemplates(values.templates);
    const converter = new CardMagicianConverter(new SymbolNormalizer(manaScribe), templates);
    const minColored = parseInt(values['min-colored']);
    const textAccepted = values['text-pattern'] ? textFilter(values['text-pattern']) : () => true;
    const { designs, stats } = await sampleDesigns({
        cards: readEgghubCards(values.egghub),
        converter,
        count: parseInt(values.count),
        seed: values.seed,
        acceptLayout: layoutFilter(values.layouts),
        ...(split ? { split, splitOf: originSplitter(setSplits), leakKeys } : {}),
        balanceLayouts: values['balance-layouts'],
        acceptCard: card => textAccepted(card) && (!minColored || coloredSymbols(card, manaScribe) >= minColored)
    });
    log(`Scanned ${stats.scanned}, accepted ${stats.accepted}, sampled ${designs.length}`
        + (split ? `, ${stats.leaked} dropped as repeats of earlier splits` : ''));
    if (stats.shortfall) log(`warning: ${stats.shortfall} fewer designs than requested`);

    let artPool = await listArt(values.art);
    let symbolPool = await loadSymbolPool(values.symbols.split(',').map(directory => path.resolve(directory)));
    if (split) {
        artPool = poolSplit(artPool, file => path.basename(file), split, setSplits.salt);
        symbolPool = poolSplit(symbolPool, symbol => symbol.id, split, setSplits.salt);
    }
    log(`${artPool.length} art images, ${symbolPool.length} set symbols`);
    const watermarkRate = parseFloat(values.watermarks);
    const optionRates = { style: parseFloat(values.options), fit: parseFloat(values['text-fit']) };
    const footerRate = parseFloat(values.footers);
    // People to credit come from the run's own designs, so a held-out split
    // credits only its own names.
    const names = creditNames(designs);
    const postTextRate = parseFloat(values['saga-post-text']);
    // postText comes from other designs of the split: a run of sagas alone has none to give.
    const postTexts = postTextRate ? postTextPool((await sampleDesigns({
        cards: readEgghubCards(values.egghub), count: 5000, seed: `${values.seed}:post-text`,
        converter: new CardMagicianConverter(new SymbolNormalizer(manaScribe), parseTemplates('M15/Main')),
        acceptLayout: layout => layout === 'main',
        ...(split ? { split, splitOf: originSplitter(setSplits), leakKeys } : {})
    })).designs) : [];
    const phyrexianRate = parseFloat(values.phyrexian);
    const entries = designs.map(design => {
        const varied = withSagaPostText(withPhyrexian(design.card, design.id, values.seed, phyrexianRate, manaScribe),
            design.id, values.seed, postTextRate, postTexts);
        const styled = withOptions(withWatermarks(varied, design.id, values.seed, watermarkRate),
            design.id, values.seed, optionRates);
        const { card, project } = withFooter(styled, design.id, values.seed, names, footerRate);
        return {
            ...design,
            card,
            project: { ...stampProject(design.id, values.seed), ...project },
            art: pickArtSlots(artPool, design, values.seed),
            symbol: pickSymbol(symbolPool, design.id, values.seed)
        };
    });

    await mkdir(runDirectory, { recursive: true });
    const extensionsDir = await prepareExtensions(
        cardMagicianRoot, path.join(runDirectory, 'runtime', 'extensions')
    );
    const imageCacheDir = imageCacheDirectory(values, provenance, runDirectory);
    if (imageCacheDir) log(`Image cache: ${imageCacheDir}`);
    const settings = {
        cardMagicianRoot,
        extensionsDir,
        imageCacheDir,
        electronFlags: values['electron-flags'].split(/\s+/).filter(Boolean),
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
                + `${result.appErrors} app errors, export ${result.timings.export}s`
                + (result.timings.exportCpu ? ` (${result.timings.exportCpu} CPU s)` : ''));
            return result;
        } catch (error) {
            log(`${name}: failed: ${error.stack}`);
            return { name, error: error.message, faceCount: 0 };
        }
    }), parseInt(values.workers));
    const renderSeconds = (performance.now() - renderStart) / 1000;

    // Card Magician changing while it rendered leaves no single build that
    // produced the run.
    const after = await cardMagicianProvenance(cardMagicianRoot);
    const changed = after.commit !== provenance.commit
        || JSON.stringify(after.dirty) !== JSON.stringify(provenance.dirty)
        || JSON.stringify(after.fonts) !== JSON.stringify(provenance.fonts);
    if (changed) {
        warnings.push('Card Magician changed while rendering; see cardMagicianAfter');
        log('warning: Card Magician changed while rendering');
    }
    const faces = results.reduce((total, result) => total + result.faceCount, 0);
    const sum = key => results.reduce((total, result) => total + (result[key] ?? 0), 0);
    const manifest = {
        schema: 'mtgrr/card-magician-run@1',
        startedAt,
        settings: {
            ...values, cardMagicianRoot, extensionsDir: path.relative(runDirectory, extensionsDir),
            imageCacheDir
        },
        cardMagician: provenance,
        ...(changed ? { cardMagicianAfter: after } : {}),
        split: split ? { name: split, version: setSplits.version, file: path.resolve(values.splits) } : null,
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
