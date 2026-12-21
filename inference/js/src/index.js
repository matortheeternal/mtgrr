import CardReaderEngine from './engine/CardReaderEngine.js';
import { readMagicCard } from './magic/pipeline.js';
import { modelDirectory } from './models.js';
import { encodePng } from './png.js';

async function defaultRuntime() {
    return import('onnxruntime-node');
}

async function defaultDecoder() {
    const { decodeRgbImage } = await import('./engine/decodeImage.js');
    return decodeRgbImage;
}

function withArtPng(record) {
    if (!record.art) return record;
    const encoded = ({ cut, ...entry }) => ({ ...entry, png: encodePng(cut) });
    return { ...record, art: record.art.map(encoded) };
}

export class CardReader {
    #engine;

    constructor(engine) {
        this.#engine = engine;
    }

    static async load(options = {}) {
        const dir = await modelDirectory(options);
        const ort = options.ort ?? await defaultRuntime();
        const decodeImage = options.decodeImage ?? await defaultDecoder();
        const { executionProviders } = options;
        const settings = { ort, decodeImage, executionProviders };
        const engine = await CardReaderEngine.load(dir, settings);
        return new CardReader(engine);
    }

    get engine() {
        return this.#engine;
    }

    async read(source, { art = false } = {}) {
        const record = await readMagicCard(this.#engine, source, { art });
        const result = typeof source === 'string' ? { image: source, ...record } : record;
        return art ? withArtPng(result) : result;
    }

    async dispose() {
        await this.#engine.dispose();
    }
}

export { CardReaderEngine, encodePng, readMagicCard };
export { CardReaderPool } from './pool/CardReaderPool.js';
export {
    checkModels, defaultCacheDirectory, downloadModels, listModels, modelManifest,
    removeModels
} from './models.js';
