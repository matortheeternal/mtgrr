// Minimal Chrome DevTools Protocol client using Node's built-in WebSocket.

const DEFAULT_TIMEOUT_MS = 30000;

function openSocket(url) {
    const socket = new WebSocket(url);
    return new Promise((resolve, reject) => {
        socket.addEventListener('open', () => resolve(socket), { once: true });
        socket.addEventListener('error', () => reject(new Error(`Cannot connect to ${url}`)),
            { once: true });
    });
}

export default class Cdp {
    #socket;
    #serial = 0;
    #pending = new Map();
    #listeners = new Set();

    static async connect(url) {
        return new Cdp(await openSocket(url));
    }

    constructor(socket) {
        this.#socket = socket;
        socket.addEventListener('message', event => this.#receive(JSON.parse(event.data)));
        socket.addEventListener('close', () => this.#rejectAll('DevTools connection closed'));
    }

    #receive(message) {
        if (!message.id) {
            for (const listener of this.#listeners) listener(message);
            return;
        }
        const reply = this.#pending.get(message.id);
        if (!reply) return;
        this.#pending.delete(message.id);
        clearTimeout(reply.timer);
        if (message.error) return reply.reject(new Error(JSON.stringify(message.error)));
        reply.resolve(message.result);
    }

    #rejectAll(reason) {
        for (const reply of this.#pending.values()) {
            clearTimeout(reply.timer);
            reply.reject(new Error(reason));
        }
        this.#pending.clear();
    }

    send(method, params = {}, sessionId = undefined, timeoutMs = DEFAULT_TIMEOUT_MS) {
        const id = ++this.#serial;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.#pending.delete(id);
                reject(new Error(`DevTools command timed out: ${method}`));
            }, timeoutMs);
            this.#pending.set(id, { resolve, reject, timer });
            this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
    }

    onEvent(listener) {
        this.#listeners.add(listener);
    }

    close() {
        this.#socket.close();
    }
}
