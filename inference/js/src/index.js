import CardReaderEngine from './engine/CardReaderEngine.js';
import { readMagicCard } from './magic/pipeline.js';
import { modelDirectory } from './models.js';

async function defaultRuntime() {
    return import('onnxruntime-node');
}

async function defaultDecoder() {
    const { decodeRgbImage } = await import('./engine/decodeImage.js');
    return decodeRgbImage;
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

    async read(source) {
        const record = await readMagicCard(this.#engine, source);
        return typeof source === 'string' ? { image: source, ...record } : record;
    }

    async dispose() {
        await this.#engine.dispose();
    }
}

export { CardReaderEngine, readMagicCard };
export {
    checkModels, defaultCacheDirectory, downloadModels, listModels, modelManifest,
    removeModels
} from './models.js';
