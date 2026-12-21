import { parentPort, workerData } from 'node:worker_threads';
import { CardReader } from '../index.js';

function errorFields(error) {
    return { message: error.message, stack: error.stack };
}

async function answer(reader, { source, options }) {
    try {
        parentPort.postMessage({ record: await reader.read(source, options) });
    } catch (error) {
        parentPort.postMessage({ error: errorFields(error) });
    }
}

async function handle(reader, message) {
    if (!message.dispose) return answer(reader, message);
    await reader.dispose();
    parentPort.close();
}

function serve(reader) {
    let previous = Promise.resolve();
    parentPort.on('message', message => {
        previous = previous.then(() => handle(reader, message));
    });
    parentPort.postMessage({ ready: true });
}

CardReader.load(workerData).then(
    serve,
    error => parentPort.postMessage({ failed: errorFields(error) })
);
