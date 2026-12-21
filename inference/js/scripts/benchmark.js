// Times the reader on a folder of card images or a dataset split, as an app reads
// them, and records the run with the machine it ran on in
// docs/benchmarks/benchmarks.json. Without --models it uses the release models,
// downloaded to the cache on first use. On WebGPU it reads 2 cards at once in a
// CardReaderPool, as Card Magician does; on the CPU, where a pool is no faster,
// it reads one card at a time with a CardReader. --workers overrides either.
//
//   node inference/js/scripts/benchmark.js --images path/to/cards --provider webgpu
//   node inference/js/scripts/benchmark.js --dataset data/datasets/mixed-v3r \
//       --models dist/models/mtgrr-v3.2-int8 --workers 1
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CardReader, CardReaderPool } from '../src/index.js';
import { hardware, machineId, software } from './machine.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const RESULTS = path.join(ROOT, 'docs/benchmarks/benchmarks.json');
const SAME_RUN = [
    'commit', 'machine', 'benchmark', 'backend', 'workers', 'models', 'dataset'
];
const PROVIDERS = { cpu: ['cpu'], webgpu: ['webgpu'] };
const DEFAULT_WORKERS = { cpu: 1, webgpu: 2 };
const IMAGE_FILE = /\.(?:png|jpe?g|webp)$/i;
const USAGE = 'Usage: node inference/js/scripts/benchmark.js --images <folder> '
    + '| --dataset <dir> [--models <folder>] [--workers <n>]';

const { values } = parseArgs({
    options: {
        images: { type: 'string' },
        dataset: { type: 'string' },
        split: { type: 'string', default: 'val' },
        cards: { type: 'string', default: '300' },
        warmup: { type: 'string', default: '8' },
        models: { type: 'string' },
        provider: { type: 'string', default: 'cpu' },
        workers: { type: 'string' },
        machine: { type: 'string' },
        note: { type: 'string' },
        keep: { type: 'boolean', default: false },
        out: { type: 'string', default: RESULTS },
        'dry-run': { type: 'boolean', default: false }
    }
});

function git(args) {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function commit() {
    const results = ':!docs/benchmarks/benchmarks.json';
    const status = ['status', '--porcelain', '--untracked-files=no', '--', '.', results];
    const dirty = git(status);
    return git(['rev-parse', '--short', 'HEAD']) + (dirty ? '-dirty' : '');
}

function today() {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function relative(file) {
    const absolute = path.resolve(file);
    const inside = absolute.startsWith(ROOT + path.sep);
    return inside ? path.relative(ROOT, absolute) : absolute;
}

function packageVersion(name) {
    const file = path.join(import.meta.dirname, '../node_modules', name, 'package.json');
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8')).version;
    } catch {
        return null;
    }
}

function modelsUsed() {
    if (values.models) return { onnx: relative(values.models) };
    const manifest = JSON.parse(fs.readFileSync(
        path.join(import.meta.dirname, '../models.json'), 'utf8'));
    return { release: manifest.name };
}

function folderImages(count) {
    const names = fs.readdirSync(values.images, { recursive: true });
    const images = names.filter(name => IMAGE_FILE.test(name)).sort();
    return images.slice(0, count).map(name => path.join(values.images, name));
}

function cardImages(count) {
    return values.images ? folderImages(count) : datasetImages(count);
}

function imageSource() {
    if (values.images) return path.basename(path.resolve(values.images));
    return `${path.basename(path.resolve(values.dataset))}/${values.split}`;
}

function datasetImages(count) {
    const index = path.join(values.dataset, 'index', `${values.split}.jsonl`);
    const rows = fs.readFileSync(index, 'utf8').split('\n').filter(Boolean);
    const image = row => path.join(values.dataset, JSON.parse(row).image);
    return rows.slice(0, count).map(image);
}

const workers = Number(values.workers ?? DEFAULT_WORKERS[values.provider]);

async function readInTurn(reader, images) {
    for (const image of images) await reader.read(image);
}

async function readAtOnce(pool, images) {
    await Promise.all(images.map(image => pool.read(image)));
}

async function timedReads(reader, images) {
    const start = performance.now();
    await (workers > 1 ? readAtOnce : readInTurn)(reader, images);
    return (performance.now() - start) / 1000;
}

function loadReader(options) {
    if (workers > 1) return CardReaderPool.load({ ...options, workers });
    return CardReader.load(options);
}

async function measure() {
    const executionProviders = PROVIDERS[values.provider];
    if (!executionProviders) throw new Error(`unknown provider ${values.provider}`);
    const warmup = Number(values.warmup);
    const images = cardImages(warmup + Number(values.cards));
    if (images.length <= warmup)
        throw new Error(`Found ${images.length} images; need more than ${warmup}`);
    const start = performance.now();
    const reader = await loadReader({ models: values.models, executionProviders });
    const loadSeconds = (performance.now() - start) / 1000;
    const warmupSeconds = await timedReads(reader, images.slice(0, warmup));
    const measured = images.slice(warmup);
    const seconds = await timedReads(reader, measured);
    await reader.dispose();
    const round = (value, digits) => Number(value.toFixed(digits));
    return {
        cards: measured.length,
        metrics: {
            msPerCard: round(1000 * seconds / measured.length, 1),
            cardsPerSecond: round(measured.length / seconds, 2),
            loadSeconds: round(loadSeconds, 2),
            warmupSeconds: round(warmupSeconds, 2),
            peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024)
        }
    };
}

function sameRun(a, b) {
    return SAME_RUN.every(key => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

function compareRuns(a, b) {
    return a.date.localeCompare(b.date) || a.machine.localeCompare(b.machine)
        || a.backend.localeCompare(b.backend);
}

function record(result, machine) {
    const empty = { machines: {}, results: [] };
    const data = fs.existsSync(values.out)
        ? JSON.parse(fs.readFileSync(values.out, 'utf8')) : empty;
    data.machines[result.machine] = machine;
    if (!values.keep) data.results = data.results.filter(old => !sameRun(old, result));
    data.results.push(result);
    data.results.sort(compareRuns);
    fs.mkdirSync(path.dirname(values.out), { recursive: true });
    fs.writeFileSync(values.out, JSON.stringify(data, null, 2) + '\n');
}

if (!values.images === !values.dataset) throw new Error(USAGE);
const machine = hardware();
const { cards, metrics } = await measure();
const versions = {
    onnxruntimeNode: packageVersion('onnxruntime-node'),
    sharp: packageVersion('sharp')
};
const result = {
    date: today(),
    commit: commit(),
    machine: values.machine ?? machineId(machine),
    benchmark: 'pipeline',
    backend: `js-${values.provider}`,
    ...workers > 1 ? { workers } : {},
    models: modelsUsed(),
    dataset: imageSource(),
    cards,
    batch: 1,
    metrics,
    software: software(versions),
    ...values.note ? { note: values.note } : {}
};
console.log(JSON.stringify(result, null, 2));
if (!values['dry-run']) {
    record(result, machine);
    console.log(`recorded in ${relative(values.out)}`);
}
