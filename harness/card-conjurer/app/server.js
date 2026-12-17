// Serves Card Conjurer's static files, and the files a render needs (art,
// set symbols) under /mtgrr/files/<id>, only once they are registered. Takes
// the finished card's pixels as a POST to /mtgrr/upload/<id>, so they need not
// be encoded or pass through DevTools as text.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const TYPES = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp',
    '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon'
};

// The creator page as the original site served it: the shared header and
// footer around the creator's content. (The repository's own index.html
// loads it with htmx instead.)
const CREATOR_PARTS = ['globalHTML/header.html', 'creator/index.html', 'globalHTML/footer.html'];
export const CREATOR_PATH = '/mtgrr/creator';

export default class CardConjurerServer {
    #files = new Map();
    #uploads = new Map();
    #serial = 0;

    constructor(root) {
        this.root = path.resolve(root);
    }

    async start() {
        this.server = http.createServer((request, response) => {
            this.#handle(request, response).catch(() => response.writeHead(500).end());
        });
        await new Promise(resolve => this.server.listen(0, '127.0.0.1', resolve));
        this.origin = `http://127.0.0.1:${this.server.address().port}`;
        return this;
    }

    /** @returns {string} the URL path a local file is served at */
    register(file) {
        const id = `${this.#files.size}${path.extname(file).toLowerCase()}`;
        this.#files.set(id, path.resolve(file));
        return `/mtgrr/files/${id}`;
    }

    /**
     * Where the page is to POST a body (`url`), the body once it has (`body`),
     * and `cancel()` to stop waiting for it.
     */
    expectUpload() {
        const id = String(this.#serial++);
        const body = new Promise(resolve => this.#uploads.set(id, resolve));
        return { url: `/mtgrr/upload/${id}`, body, cancel: () => this.#uploads.delete(id) };
    }

    async #handle(request, response) {
        const { pathname } = new URL(request.url, this.origin);
        if (request.method === 'POST' && pathname.startsWith('/mtgrr/upload/')) {
            const id = pathname.slice('/mtgrr/upload/'.length);
            if (!this.#uploads.has(id)) return response.writeHead(404).end();
            const chunks = [];
            for await (const chunk of request) chunks.push(chunk);
            this.#uploads.get(id)?.(Buffer.concat(chunks));
            this.#uploads.delete(id);
            response.writeHead(204).end();
            return;
        }
        if (pathname === CREATOR_PATH) {
            const parts = await Promise.all(CREATOR_PARTS.map(file => readFile(path.join(this.root, file), 'utf8')));
            response.writeHead(200, { 'content-type': TYPES['.html'] }).end(parts.join('\n'));
            return;
        }
        let file = pathname.startsWith('/mtgrr/files/')
            ? this.#files.get(pathname.slice('/mtgrr/files/'.length))
            : path.join(this.root, decodeURIComponent(pathname));
        if (!file || !(file === this.root || file.startsWith(this.root + path.sep) || this.#isRegistered(file)))
            return response.writeHead(404).end();
        const info = await stat(file).catch(() => null);
        if (info?.isDirectory()) file = path.join(file, 'index.html');
        else if (!info) return response.writeHead(404).end();
        response.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
        createReadStream(file).on('error', () => response.end()).pipe(response);
    }

    #isRegistered(file) {
        for (const registered of this.#files.values()) if (registered === file) return true;
        return false;
    }

    close() {
        this.server?.close();
    }
}
