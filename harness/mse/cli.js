#!/usr/bin/env node
// Generates labeled card images by rendering EggHub designs with Magic Set
// Editor (built from the mtgrr-labels branch, which writes render labels).
// Designs are converted as for Card Magician, then into MSE cards, so the
// same seed draws designs from the same pool.
//
//   node harness/mse/cli.js --count 50 --name try-1
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readEgghubCards } from '../card-magician/designs/egghub.js';
import M15Converter from '../card-magician/designs/m15.js';
import Rejection from '../lib/Rejection.js';
import { sampleDesigns } from '../card-magician/designs/sample.js';
import SymbolNormalizer, { loadManaScribe } from '../card-magician/designs/symbols.js';
import { listArt, pickArtSlots } from '../card-magician/project/art.js';
import { SPLITS, leakKeys, loadSetSplits, originSplitter, poolSplit } from '../splits/split.js';
import { ALL_STYLESHEETS, STYLES, mseCard, mseOptions } from './designs/mseCard.js';
import { cardFooter, setInfo } from './designs/mseFooter.js';
import { creditNames } from '../lib/footer.js';
import { faceLines, unreadFields } from './labels/lines.js';
import { exportImages, prepareHome } from './render.js';
import { coloredSymbols, withPhyrexian } from '../card-magician/designs/variants.js';
import { packageVersion, writeSet } from './set/writeSet.js';

const home = os.homedir();
const options = {
    count: { type: 'string', default: '50' },
    seed: { type: 'string', default: 'mtgrr' },
    'batch-size': { type: 'string', default: '200' },
    layouts: { type: 'string', default: Object.keys(STYLES).join(',') },
    // The share of cards given a border color or frame options, and whether
    // footers are filled (set code, language, numbers, credits, legal text).
    options: { type: 'string', default: '0.2' },
    footers: { type: 'string', default: '1' },
    // The share of designs whose colored mana symbols all become Phyrexian
    // ones of random colors, and the fewest colored symbols a design needs to
    // be sampled (designs/variants.js).
    phyrexian: { type: 'string', default: '0' },
    'min-colored': { type: 'string', default: '0' },
    split: { type: 'string' },
    splits: { type: 'string', default: path.join(import.meta.dirname, '../splits/egghub-v1.json') },
    'balance-layouts': { type: 'boolean', default: false },
    // 1 exports at the stylesheets' own size (375x523), 2 at 750x1046.
    scale: { type: 'string', default: '2' },
    out: { type: 'string', default: 'data/mse' },
    name: { type: 'string' },
    mse: { type: 'string', default: path.join(home, 'git/MagicSetEditor2/build/magicseteditor') },
    'mse-data': { type: 'string', default: path.join(home, '.magicseteditor') },
    egghub: { type: 'string', default: path.join(home, 'git/aether-index/data/egghub') },
    art: { type: 'string', default: path.join(home, 'git/aether-index/data/scryfall/art') },
    'card-magician': { type: 'string', default: path.join(home, 'git/card-magician') },
    help: { type: 'boolean', short: 'h' }
};

function log(message) {
    console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function chunk(items, size) {
    const chunks = [];
    for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
    return chunks;
}

// Converts as Card Magician does, and also rejects designs MSE cannot draw
// the same way. The design's card stays Card Magician's, so its id matches.
class MseConverter {
    constructor(converter) {
        this.converter = converter;
    }

    convert(card, context) {
        const result = this.converter.convert(card, context);
        if (result.rejected || !STYLES[result.layout]) return result;
        try {
            mseCard(result);
            return result;
        } catch (error) {
            if (error instanceof Rejection) return { rejected: error.reason };
            throw error;
        }
    }
}

// Image files are named after each card's notes, which MSE cleans to letters,
// digits, spaces and "_-." (clean_filename); base names end in the design id,
// so the stems stay unique.
function fileStem(baseName) {
    return baseName.replace(/[^A-Za-z0-9 _.-]/g, '').replace(/^[ .]+|[ .]+$/g, '');
}

async function renderBatch({ name, directory, entries, settings }) {
    const cards = entries.map(entry => {
        const card = mseCard(entry);
        const options = mseOptions(card, `${settings.seed}:${entry.id}`, settings.optionRate);
        const styling = { ...card.styling, ...options.styling };
        const footer = settings.footers ? cardFooter(entry, `${settings.seed}:${entry.id}`, settings.names) : {};
        return {
            ...card, fields: { ...card.fields, ...footer, ...options.fields },
            ...(Object.keys(styling).length ? { styling } : {}),
            notes: fileStem(entry.baseName), art: entry.art['front.artImage']
        };
    });
    const info = settings.footers
        ? setInfo(`${settings.seed}:${name}`, entries.map(entry => String(entry.card.front.setCode ?? ''))) : {};
    const setPath = await writeSet(directory, 'cards', cards, settings.versions, info);
    const imageDirectory = path.join(directory, 'images');
    const started = Date.now();
    const { stdout, stderr } = await exportImages({
        mse: settings.mse, home: settings.home, setPath, imageDirectory, timeoutMs: settings.timeoutMs
    });
    const seconds = (Date.now() - started) / 1000;
    await writeFile(path.join(directory, 'mse.log'), `${stdout}\n--- stderr\n${stderr}`);
    const lines = [];
    const described = [];
    for (const [index, entry] of entries.entries()) {
        const image = path.join(path.basename(directory), 'images', `${cards[index].notes}.png`);
        const labelFile = path.join(directory, 'images', `${cards[index].notes}.png.labels.json`);
        const label = await readFile(labelFile, 'utf8').then(JSON.parse).catch(() => null);
        const card = {
            baseName: entry.baseName, designId: entry.id, layout: entry.layout, origin: entry.origin,
            stylesheet: cards[index].stylesheet, styling: cards[index].styling ?? null, art: entry.art,
            image: label ? image : null
        };
        if (label) {
            const [face] = label.faces;
            card.unread = unreadFields(face);
            for (const line of faceLines(face))
                lines.push({ image, layout: entry.layout, template: `mse/${cards[index].stylesheet}`, ...line });
        }
        described.push(card);
    }
    const missing = described.filter(card => !card.image).length;
    await writeFile(path.join(directory, 'batch.json'), JSON.stringify({ batch: name, seconds, missing, cards: described }, null, 2));
    return { name, seconds, cards: described, lines, missing, errors: stderr.trim() ? stderr.trim().split('\n').length : 0 };
}

async function main() {
    const { values } = parseArgs({ options });
    if (values.help) {
        for (const [name, option] of Object.entries(options)) console.log(`  --${name}${option.default ? ` (default: ${option.default})` : ''}`);
        return;
    }
    const runName = values.name ?? new Date().toISOString().replace(/[:.]/g, '-');
    const runDirectory = path.resolve(values.out, runName);
    const split = values.split ?? null;
    if (split && !SPLITS.includes(split)) throw new Error(`--split must be one of ${SPLITS.join(', ')}`);
    const setSplits = split ? await loadSetSplits(path.resolve(values.splits)) : null;

    log('Sampling designs from EggHub');
    const manaScribe = await loadManaScribe(path.resolve(values['card-magician']));
    const converter = new MseConverter(new M15Converter(new SymbolNormalizer(manaScribe)));
    const layouts = new Set(values.layouts.split(','));
    const { designs, stats } = await sampleDesigns({
        cards: readEgghubCards(values.egghub),
        converter,
        count: parseInt(values.count),
        seed: values.seed,
        acceptLayout: layout => layouts.has(layout),
        ...(split ? { split, splitOf: originSplitter(setSplits), leakKeys } : {}),
        balanceLayouts: values['balance-layouts'],
        acceptCard: card => coloredSymbols(card, manaScribe) >= parseInt(values['min-colored'])
    });
    log(`Scanned ${stats.scanned}, accepted ${stats.accepted}, sampled ${designs.length}`);

    let artPool = await listArt(values.art);
    if (split) artPool = poolSplit(artPool, file => path.basename(file), split, setSplits.salt);
    const entries = designs.map(design => ({
        ...design, card: withPhyrexian(design.card, design.id, values.seed, parseFloat(values.phyrexian), manaScribe),
        art: pickArtSlots(artPool, design, values.seed)
    }));

    const mseHome = await prepareHome(path.join(runDirectory, 'home'), {
        mseData: path.resolve(values['mse-data']), scale: parseFloat(values.scale)
    });
    const mseData = path.resolve(values['mse-data']);
    const versions = { game: await packageVersion(mseData, 'magic.mse-game') };
    for (const stylesheet of ALL_STYLESHEETS)
        versions[stylesheet] = await packageVersion(mseData, `magic-${stylesheet}.mse-style`);
    const settings = {
        mse: path.resolve(values.mse), home: mseHome, versions, timeoutMs: 60 * 60 * 1000,
        seed: values.seed, optionRate: parseFloat(values.options), footers: values.footers !== '0', names: creditNames(designs)
    };
    const results = [];
    for (const [index, batchEntries] of chunk(entries, parseInt(values['batch-size'])).entries()) {
        const name = `batch-${String(index).padStart(4, '0')}`;
        log(`${name}: rendering ${batchEntries.length} designs`);
        const result = await renderBatch({ name, directory: path.join(runDirectory, 'batches', name), entries: batchEntries, settings });
        log(`${name}: ${result.cards.length - result.missing} images in ${result.seconds}s, ${result.missing} missing, ${result.errors} lines on stderr`);
        results.push(result);
    }
    // Laid out as a dataset split (harness/dataset/build.js) for the detector's tools.
    const splitName = split ?? 'all';
    const lines = results.flatMap(result => result.lines.map(line => ({ ...line, image: path.join('batches', line.image) })));
    const images = results.flatMap(result => result.cards.filter(card => card.image)
        .map(card => ({ image: path.join('batches', card.image), layout: card.layout, stylesheet: card.stylesheet })));
    await mkdir(path.join(runDirectory, 'lines'), { recursive: true });
    await mkdir(path.join(runDirectory, 'index'), { recursive: true });
    await writeFile(path.join(runDirectory, 'lines', `${splitName}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
    await writeFile(path.join(runDirectory, 'index', `${splitName}.jsonl`), images.map(image => JSON.stringify(image)).join('\n') + '\n');
    const manifest = {
        schema: 'mtgrr/mse-run@1',
        settings: values,
        mse: { binary: settings.mse, versions },
        split: split ? { name: split, version: setSplits.version } : null,
        sample: stats,
        batches: results.map(({ name, seconds, missing, errors, cards }) => ({ name, seconds, missing, errors, cards: cards.length })),
        totals: { designs: entries.length, images: images.length, lines: lines.length }
    };
    await writeFile(path.join(runDirectory, 'run.json'), JSON.stringify(manifest, null, 2));
    log(`Done: ${lines.length} lines. Manifest: ${path.join(runDirectory, 'run.json')}`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
