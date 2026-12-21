import { Worker } from 'node:worker_threads';
import { modelDirectory } from '../models.js';

const WORKER_FILE = new URL('./worker.js', import.meta.url);
const DEFAULT_WORKERS = 2;
const UNSENDABLE = ['ort', 'decodeImage'];

function workerSettings(options) {
    const unsendable = UNSENDABLE.filter(name => options[name]);
    if (unsendable.length) {
        const names = unsendable.join(' and ');
        throw new TypeError(`CardReaderPool cannot send ${names} to a worker thread`);
    }
    return { executionProviders: options.executionProviders };
}

function workerError({ message, stack }) {
    const error = new Error(message);
    error.stack = stack;
    return error;
}

function started(worker) {
    return new Promise((resolve, reject) => {
        worker.once('error', reject);
        worker.once('message', message => {
            worker.off('error', reject);
            if (message.ready) return resolve(worker);
            reject(workerError(message.failed));
        });
    });
}

async function preloadNativeModules() {
    await Promise.allSettled([import('sharp'), import('onnxruntime-node')]);
}

function withBuffers(record) {
    if (!record.art) return record;
    const entry = ({ png, ...rest }) => (png ? { ...rest, png: Buffer.from(png) } : rest);
    return { ...record, art: record.art.map(entry) };
}

function settle(job, { record, error }) {
    if (error) return job.reject(workerError(error));
    job.resolve(withBuffers(record));
}

export class CardReaderPool {
    #workers;
    #exits;
    #idle = [];
    #queue = [];
    #jobs = new Map();
    #failure = null;

    constructor(workers) {
        this.#workers = workers;
        this.#exits = workers.map(worker => new Promise(resolve => {
            worker.once('exit', resolve);
        }));
        for (const worker of workers) {
            worker.on('message', message => this.#finish(worker, message));
            worker.on('error', error => this.#fail(worker, error));
            this.#idle.push(worker);
        }
    }

    static async load(options = {}) {
        const { workers = DEFAULT_WORKERS } = options;
        const workerData = workerSettings(options);
        workerData.models = await modelDirectory(options);
        await preloadNativeModules();
        const spawn = () => new Worker(WORKER_FILE, { workerData });
        const spawned = Array.from({ length: workers }, spawn);
        const results = await Promise.allSettled(spawned.map(started));
        const failed = results.find(result => result.status === 'rejected');
        if (!failed) return new CardReaderPool(spawned);
        await Promise.all(spawned.map(worker => worker.terminate()));
        throw failed.reason;
    }

    get size() {
        return this.#workers.length;
    }

    read(source, options = {}) {
        if (this.#failure) return Promise.reject(this.#failure);
        return new Promise((resolve, reject) => {
            this.#queue.push({ source, options, resolve, reject });
            this.#dispatch();
        });
    }

    async dispose() {
        this.#failure ??= new Error('CardReaderPool was disposed');
        for (const job of this.#queue.splice(0)) job.reject(this.#failure);
        for (const worker of this.#workers) worker.postMessage({ dispose: true });
        await Promise.all(this.#exits);
    }

    #dispatch() {
        while (this.#idle.length && this.#queue.length) {
            const worker = this.#idle.pop();
            const job = this.#queue.shift();
            this.#jobs.set(worker, job);
            worker.postMessage({ source: job.source, options: job.options });
        }
    }

    #finish(worker, message) {
        const job = this.#jobs.get(worker);
        if (!job) return;
        this.#jobs.delete(worker);
        this.#idle.push(worker);
        settle(job, message);
        this.#dispatch();
    }

    #fail(worker, error) {
        this.#failure ??= error;
        this.#jobs.get(worker)?.reject(error);
        this.#jobs.delete(worker);
        for (const job of this.#queue.splice(0)) job.reject(error);
    }
}
