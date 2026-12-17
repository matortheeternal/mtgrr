// Saves rendered cards with resize.py, in a few long-lived Python processes,
// so a card's pixels are resized and written while the next card draws.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import readline from 'node:readline';

class Worker {
    constructor(python) {
        this.child = spawn(python, ['-I', path.join(import.meta.dirname, 'resize.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
        this.waiting = [];
        this.closed = once(this.child, 'exit');
        readline.createInterface({ input: this.child.stdout }).on('line', line => {
            const { resolve, reject } = this.waiting.shift();
            if (line.startsWith('ok ')) resolve(parseFloat(line.slice(3)));
            else reject(new Error(`resize: ${line}`));
        });
        this.child.on('exit', code => {
            for (const { reject } of this.waiting.splice(0)) reject(new Error(`resize.py exited with ${code}`));
        });
    }

    save(target, pixels, width, height, targetWidth) {
        return new Promise((resolve, reject) => {
            this.waiting.push({ resolve, reject });
            this.child.stdin.write(`${target}\t${width}\t${height}\t${targetWidth}\n`);
            this.child.stdin.write(pixels);
        });
    }

    async close() {
        this.child.stdin.end();
        await this.closed;
    }
}

export default class Resizer {
    constructor(python, workers = 1) {
        this.workers = Array.from({ length: Math.max(1, workers) }, () => new Worker(python));
    }

    /**
     * Writes RGBA `pixels` (`width` x `height`) as a PNG at `target`, resized
     * to `targetWidth` px wide (0 keeps the size). @returns {Promise<number>} the scale
     */
    save(target, pixels, width, height, targetWidth) {
        const worker = this.workers.reduce((best, other) => other.waiting.length < best.waiting.length ? other : best);
        return worker.save(target, pixels, width, height, targetWidth);
    }

    async close() {
        await Promise.all(this.workers.map(worker => worker.close()));
    }
}
