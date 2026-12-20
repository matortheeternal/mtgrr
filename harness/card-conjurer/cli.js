#!/usr/bin/env node
// Generates labeled card images by rendering EggHub designs with Card
// Conjurer. Designs are converted as for Card Magician, then imported into
// Card Conjurer as Scryfall cards, so the same seed draws the same designs.
//
//   node harness/card-conjurer/cli.js --count 50 --split val --name val-50
//
// Images are resized to --width px wide (750, the detector's size) as they
// are rendered, with their labels scaled to match; --width 0 keeps Card
// Conjurer's full 2010x2814 export (7 MB a card). Each browser has a Python
// process that resizes and saves its cards. Browsers draw on the GPU; --draw
// cpu draws on the CPU instead, about three times slower.
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { readEgghubCards } from '../card-magician/designs/egghub.js';
import M15Converter from '../card-magician/designs/m15.js';
import Rejection from '../lib/Rejection.js';
import { sampleDesigns } from '../card-magician/designs/sample.js';
import SymbolNormalizer, { loadManaScribe } from '../card-magician/designs/symbols.js';
import { listArt, pickArtSlots } from '../card-magician/project/art.js';
import { loadSymbolPool, pickSymbol } from '../symbols/pool.js';
import { SPLITS, leakKeys, loadSetSplits, originSplitter, poolSplit } from '../splits/split.js';
import CardConjurerApp from './app/CardConjurerApp.js';
import Resizer from './app/resize.js';
import { LAYOUTS, scryfallCard } from './designs/scryfall.js';
import { collectorInfo, frameOf } from './designs/variety.js';
import { creditNames } from '../lib/footer.js';
import { cardLines } from './labels/lines.js';
import { coloredSymbols, withPhyrexian } from '../card-magician/designs/variants.js';

const home = os.homedir();
const options = {
    count: { type: 'string', default: '50' },
    seed: { type: 'string', default: 'mtgrr' },
    // The share of designs whose colored mana symbols all become Phyrexian
    // ones of random colors, and the fewest colored symbols a design needs to
    // be sampled (designs/variants.js).
    phyrexian: { type: 'string', default: '0' },
    'min-colored': { type: 'string', default: '0' },
    split: { type: 'string' },
    splits: { type: 'string', default: path.join(import.meta.dirname, '../splits/egghub-v1.json') },
    out: { type: 'string', default: 'data/card-conjurer' },
    name: { type: 'string' },
    'card-conjurer': { type: 'string', default: path.join(home, 'git/cardconjurer') },
    egghub: { type: 'string', default: path.join(home, 'git/aether-index/data/egghub') },
    art: { type: 'string', default: path.join(home, 'git/aether-index/data/scryfall/art') },
    symbols: { type: 'string', default: 'data/symbols/scryfall,data/symbols/local' },
    'card-magician': { type: 'string', default: path.join(home, 'git/card-magician') },
    browsers: { type: 'string', default: '1' },
    draw: { type: 'string', default: 'gpu' },
    width: { type: 'string', default: '750' },
    python: { type: 'string', default: path.join(import.meta.dirname, '../../.venv/bin/python') },
    // The share of cards drawn in a frame other than Regular, and whether the
    // collector information (number, rarity, set, language, artist) is drawn.
    frames: { type: 'string', default: '0.3' },
    footers: { type: 'string', default: '1' },
    help: { type: 'boolean', short: 'h' }
};

function log(message) {
    console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

const FILENAME_UNSAFE = /[\\/:*?"<>|\u0000-\u001f]/g;

// Converts as Card Magician does, and also rejects designs Card Conjurer
// cannot draw the same way. The design's card stays Card Magician's, so its
// id matches.
class CardConjurerConverter {
    constructor(converter, braces) {
        this.converter = converter;
        this.braces = braces;
    }

    convert(card, context) {
        const result = this.converter.convert(card, context);
        if (result.rejected || !LAYOUTS.includes(result.layout)) return result;
        try {
            scryfallCard(result, this.braces);
            return result;
        } catch (error) {
            if (error instanceof Rejection) return { rejected: error.reason };
            throw error;
        }
    }
}

async function main() {
    const { values } = parseArgs({ options });
    if (values.help) {
        for (const [name, option] of Object.entries(options)) console.log(`  --${name}${option.default ? ` (default: ${option.default})` : ''}`);
        return;
    }
    const runDirectory = path.resolve(values.out, values.name ?? new Date().toISOString().replace(/[:.]/g, '-'));
    const split = values.split ?? null;
    if (split && !SPLITS.includes(split)) throw new Error(`--split must be one of ${SPLITS.join(', ')}`);
    if (!['gpu', 'cpu'].includes(values.draw)) throw new Error('--draw must be gpu or cpu');
    const setSplits = split ? await loadSetSplits(path.resolve(values.splits)) : null;

    log('Sampling designs from EggHub');
    const manaScribe = await loadManaScribe(path.resolve(values['card-magician']));
    const braces = symbols => manaScribe.ManaCost.parse(symbols).toString(true);
    const converter = new CardConjurerConverter(new M15Converter(new SymbolNormalizer(manaScribe)), braces);
    const sampled = await sampleDesigns({
        cards: readEgghubCards(values.egghub), converter, count: parseInt(values.count), seed: values.seed,
        acceptLayout: layout => LAYOUTS.includes(layout),
        acceptCard: card => coloredSymbols(card, manaScribe) >= parseInt(values['min-colored']),
        ...(split ? { split, splitOf: originSplitter(setSplits), leakKeys } : {})
    });
    const { stats } = sampled;
    const designs = sampled.designs.map(design => ({
        ...design, card: withPhyrexian(design.card, design.id, values.seed, parseFloat(values.phyrexian), manaScribe)
    }));
    log(`Scanned ${stats.scanned}, accepted ${stats.accepted}, sampled ${designs.length}`);

    let artPool = await listArt(values.art);
    let symbolPool = await loadSymbolPool(values.symbols.split(',').map(directory => path.resolve(directory)));
    if (split) {
        artPool = poolSplit(artPool, file => path.basename(file), split, setSplits.salt);
        symbolPool = poolSplit(symbolPool, symbol => symbol.id, split, setSplits.salt);
    }
    const names = creditNames(designs);
    const imageDirectory = path.join(runDirectory, 'images');
    const symbolDirectory = path.join(runDirectory, 'symbols');
    await mkdir(imageDirectory, { recursive: true });
    await mkdir(symbolDirectory, { recursive: true });

    const splitName = split ?? 'all';
    // Each browser renders one card at a time; cards are handed out in order
    // and their results kept in order.
    const apps = [];
    const browsers = Math.max(1, parseInt(values.browsers));
    const width = parseInt(values.width);
    const resizer = new Resizer(path.resolve(values.python), browsers);
    const rendered = new Array(designs.length);
    const started = performance.now();
    try {
        for (let i = 0; i < browsers; i++)
            apps.push(await CardConjurerApp.launch({ root: values['card-conjurer'], gpu: values.draw !== 'cpu' }));
        let next = 0;
        let finished = 0;
        await Promise.all(apps.map(async app => {
            // A card is saved while the browser draws the next; at most one waits.
            let saving = null;
            while (next < designs.length) {
                const index = next++;
                const { saved, ...result } = await renderCard(app, designs[index]);
                rendered[index] = result;
                await saving;
                saving = saved;
                if (++finished % 10 === 0) log(`${finished} cards`);
            }
            await saving;
        }));
    } finally {
        await Promise.all(apps.map(app => app.close()));
        await resizer.close();
    }
    const blocked = apps.reduce((total, app) => total + app.blocked.length, 0);

    async function renderCard(app, design) {
        const art = pickArtSlots(artPool, design, values.seed)['front.artImage'];
        const symbol = pickSymbol(symbolPool, design.id, values.seed);
        const symbolFile = path.join(symbolDirectory, `${symbol.id.replace(/\//g, '_')}.svg`);
        await writeFile(symbolFile, symbol.svg);
        const scryfall = scryfallCard(design, braces);
        const key = `${values.seed}:${design.id}`;
        const info = values.footers !== '0' ? collectorInfo(design, key, names) : null;
        const frame = frameOf(key, parseFloat(values.frames));
        const result = await app.render({
            scryfall, art, symbol: symbolFile, artist: info?.artist ?? design.card.front.illustrator ?? '', frame, info
        });
        const stem = design.baseName.replace(FILENAME_UNSAFE, '');
        const image = path.join('images', `${stem}.png`);
        const scale = width ? width / result.width : 1;
        const saved = resizer.save(path.join(runDirectory, image), result.pixels, result.width, result.height, width);
        saved.catch(() => {}); // awaited later, by the loop
        // Marks stay in the canvas's pixels; lines are in the saved image's.
        await writeFile(path.join(imageDirectory, `${stem}.marks.json`), JSON.stringify(result.marks));
        // The collector number is drawn letter-spaced; its label is the number as typed.
        const typed = info?.number ?? '';
        const lines = cardLines(result.marks).map(line => ({
            image, layout: design.layout, template: `cc/${result.version}`, ...line,
            ...(line.region === 'Footer:renderInfo/number' && line.text.replace(/ /g, '') === typed.replace(/ /g, '')
                ? { text: typed } : {}),
            matrix: line.matrix.map(value => value * scale)
        }));
        const covered = lines.filter(line => line.covered).map(line => line.text);
        return {
            saved,
            lines,
            card: {
                baseName: design.baseName, designId: design.id, layout: design.layout, origin: design.origin,
                art, symbol: symbol.id, image, frame, info, canvas: [result.width, result.height],
                size: [Math.round(result.width * scale), Math.round(result.height * scale)], scale, scryfall, text: result.text,
                ...(covered.length ? { covered } : {}),
                ...(result.errors.length ? { errors: result.errors } : {})
            }
        };
    }
    const lines = rendered.flatMap(result => result.lines);
    const cards = rendered.map(result => result.card);
    const seconds = (performance.now() - started) / 1000;
    await mkdir(path.join(runDirectory, 'lines'), { recursive: true });
    await mkdir(path.join(runDirectory, 'index'), { recursive: true });
    await writeFile(path.join(runDirectory, 'lines', `${splitName}.jsonl`), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
    // Cards with text hidden under the set symbol cannot be answered from the
    // image, and cards whose page threw while drawing may be missing parts
    // (Card Conjurer has no Nyx frame for colorless enchantment creatures):
    // both stay in run.json, marked `covered` or with `errors`, but out of the index.
    await writeFile(path.join(runDirectory, 'index', `${splitName}.jsonl`),
        cards.filter(card => !card.covered && !card.errors).map(card => JSON.stringify({ image: card.image, layout: card.layout })).join('\n') + '\n');
    await writeFile(path.join(runDirectory, 'run.json'), JSON.stringify({
        schema: 'mtgrr/card-conjurer-run@1', settings: values,
        split: split ? { name: split, version: setSplits.version } : null,
        sample: stats, seconds, browsers: apps.length, blocked, cards
    }, null, 2));
    const covered = cards.filter(card => card.covered).length;
    const failed = cards.filter(card => card.errors).length;
    log(`Done: ${cards.length} cards (${covered} with covered text and ${failed} with page errors, left out of the index), ${lines.length} lines `
        + `in ${Math.round(seconds)}s (${blocked} outside requests blocked)`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
