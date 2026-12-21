import fs from 'node:fs/promises';
import path from 'node:path';
import { cardTensor, cutLineCrop, linesFromMaps } from './detector.js';
import { extractVisualInputs, runVisualModels } from './visual.js';
import { readLineCrops } from './reader.js';
import { loadArtMaps } from './artMaps.js';

const PROVIDER_ATTEMPTS = [['webgpu', 'cpu'], ['cpu']];

async function readJson(file, fallback) {
    try {
        return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
        throw error;
    }
}

async function createSession(ort, modelPath, attempts) {
    for (const executionProviders of attempts) {
        try {
            return await ort.InferenceSession.create(modelPath, { executionProviders });
        } catch {
            continue;
        }
    }
    return ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'] });
}

async function createSessions(ort, dir, config, attempts) {
    const create = name => createSession(ort, path.join(dir, `${name}.onnx`), attempts);
    const [detector, reader] = await Promise.all([create('detector'), create('reader')]);
    const visuals = {};
    for (const task of Object.keys(config.visual.outputs))
        visuals[task] = await create(`visual-${task}`);
    return { detector, reader, visuals };
}

export default class CardReaderEngine {
    #ort;
    #decodeImage;
    #config;
    #masks;
    #sessions;
    #dir;
    #artMaps = null;
    #cachedSource = null;
    #cachedImage = null;

    constructor({ ort, decodeImage, config, masks, sessions, dir }) {
        this.#ort = ort;
        this.#decodeImage = decodeImage;
        this.#config = config;
        this.#masks = masks;
        this.#sessions = sessions;
        this.#dir = dir;
    }

    static async load(dir, { ort, decodeImage, executionProviders } = {}) {
        const config = await readJson(path.join(dir, 'config.json'));
        const masks = await readJson(path.join(dir, 'masks.json'), {});
        const attempts = executionProviders ? [executionProviders] : PROVIDER_ATTEMPTS;
        const sessions = await createSessions(ort, dir, config, attempts);
        return new CardReaderEngine({ ort, decodeImage, config, masks, sessions, dir });
    }

    get config() {
        return this.#config;
    }

    maskRows(template) {
        return template ? this.#masks.templates?.[template] ?? null : null;
    }

    artMaps() {
        if (!this.#dir) return Promise.resolve({ shown: 255, templates: {} });
        this.#artMaps ??= loadArtMaps(this.#dir, this.#decodeImage);
        return this.#artMaps;
    }

    async decode(source) {
        if (typeof source !== 'string') return source;
        if (this.#cachedSource === source) return this.#cachedImage;
        const image = await this.#decodeImage(source);
        this.#cachedSource = source;
        this.#cachedImage = image;
        return image;
    }

    async detect(scaled) {
        const { detector } = this.#sessions;
        const settings = this.#config.detector;
        const { data, dims, height, width } = cardTensor(scaled, settings.multiple);
        const output = await detector.run({
            [detector.inputNames[0]]: new this.#ort.Tensor('float32', data, dims)
        });
        const maps = output[detector.outputNames[0]];
        return linesFromMaps(maps.data, maps.dims, height, width, settings.regions,
                             settings.stride);
    }

    async see(scaled, lines) {
        return this.seeInputs(extractVisualInputs(scaled, lines, this.#config.visual));
    }

    async seeInputs(inputs) {
        const { visuals } = this.#sessions;
        return runVisualModels(visuals, inputs, this.#config.visual, this.#ort);
    }

    async read(items) {
        if (!items.length) return [];
        const height = this.#config.reader.height;
        const crops = items.map(item => cutLineCrop(item.image, item.line, height));
        const { reader } = this.#sessions;
        return readLineCrops(reader, crops, this.#config.reader, this.#ort);
    }

    async dispose() {
        this.#cachedSource = null;
        this.#cachedImage = null;
        const { detector, reader, visuals } = this.#sessions;
        for (const session of [detector, reader, ...Object.values(visuals)])
            await session.release?.();
    }
}
