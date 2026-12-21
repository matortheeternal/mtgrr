import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { CardReaderPool } from './CardReaderPool.js';

class FakeWorker extends EventEmitter {
    busy = 0;
    mostBusy = 0;
    handled = [];

    constructor(reply = source => ({ record: { image: source } })) {
        super();
        this.reply = reply;
    }

    postMessage(message) {
        if (message.dispose) {
            setImmediate(() => this.emit('exit', 0));
            return;
        }
        this.busy++;
        this.mostBusy = Math.max(this.mostBusy, this.busy);
        this.handled.push(message.source);
        setImmediate(() => {
            this.busy--;
            this.emit('message', this.reply(message.source));
        });
    }
}

describe('CardReaderPool', () => {
    it('spreads reads over its workers, one at a time each', async () => {
        const workers = [new FakeWorker(), new FakeWorker()];
        const pool = new CardReaderPool(workers);
        const sources = ['a', 'b', 'c', 'd', 'e'];
        const records = await Promise.all(sources.map(source => pool.read(source)));
        expect(records.map(record => record.image)).toEqual(sources);
        expect(workers.every(worker => worker.handled.length > 0)).toBe(true);
        expect(Math.max(...workers.map(worker => worker.mostBusy))).toBe(1);
        expect(pool.size).toBe(2);
    });

    it('gives art PNGs back as Buffers', async () => {
        const png = new Uint8Array([1, 2, 3]);
        const art = [{ slot: 'artImage', png }, { slot: 'x' }];
        const reply = () => ({ record: { art } });
        const pool = new CardReaderPool([new FakeWorker(reply)]);
        const [cut, empty] = (await pool.read('a')).art;
        expect(Buffer.isBuffer(cut.png)).toBe(true);
        expect([...cut.png]).toEqual([1, 2, 3]);
        expect('png' in empty).toBe(false);
    });

    it('rejects only the read whose worker reported an error', async () => {
        const reply = source => (source === 'bad'
            ? { error: { message: 'run failed', stack: 'Error: run failed' } }
            : { record: { image: source } });
        const pool = new CardReaderPool([new FakeWorker(reply)]);
        const bad = pool.read('bad');
        const good = pool.read('good');
        await assert.rejects(bad, { message: 'run failed' });
        expect((await good).image).toBe('good');
    });

    it('rejects pending and later reads after a worker crashes', async () => {
        const worker = new FakeWorker();
        worker.postMessage = () => {};
        const pool = new CardReaderPool([worker]);
        const running = pool.read('a');
        const queued = pool.read('b');
        worker.emit('error', new Error('crashed'));
        await assert.rejects(running, { message: 'crashed' });
        await assert.rejects(queued, { message: 'crashed' });
        await assert.rejects(pool.read('c'), { message: 'crashed' });
    });

    it('waits for its workers to exit when disposed', async () => {
        const workers = [new FakeWorker(), new FakeWorker()];
        const pool = new CardReaderPool(workers);
        await pool.read('a');
        await pool.dispose();
        await assert.rejects(pool.read('b'), { message: 'CardReaderPool was disposed' });
    });

    it('refuses options that cannot reach a worker thread', async () => {
        const load = CardReaderPool.load({ ort: {}, models: '/nowhere' });
        await assert.rejects(load, TypeError);
    });
});
