// Runs Card Conjurer in headless Chromium and drives it as a user would:
// with the Regular M15 auto-frame on, a card is imported (Card Conjurer's own
// Scryfall import), then its art and set symbol are uploaded. Requests that
// leave the machine (Scryfall lookups) go to a proxy that refuses them all.
// MTGRR_CHROMIUM_FLAGS adds flags to Chromium's (space-separated), to try
// other ways of drawing.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Cdp from '../../lib/cdp.js';
import { waitFor } from '../../lib/wait.js';
import Blocker from './blocker.js';
import CardConjurerServer, { CREATOR_PATH } from './server.js';

const TRACKER = path.join(import.meta.dirname, 'tracker.js');
// Card Conjurer redraws its whole frame (about 0.45 s on its 2010x2814 canvas)
// each time a frame layer's image loads, and then the card; one import loads a
// dozen or more. Here redraw requests are coalesced, so a burst of loads costs
// one redraw. The final image is unchanged: a redraw reads the card as it is
// when it runs.
const COALESCE_MS = 25;
// A card is done when no redraw is waiting or running, Card Conjurer's delayed
// text and frame updates (500 ms timers) have started, every image has loaded,
// and nothing has been drawn for this long.
const QUIET_MS = 200;
// Card Conjurer waits 500 ms after an edit before it redraws the text or
// picks the frame, so that typing doesn't redraw on every key. An import sets
// everything at once, so here it waits only long enough to coalesce a burst.
const BUFFER_MS = 25;
const AUTO_FRAME = 'M15Regular-1';
// Headless Chromium draws on the CPU unless told to use the GPU (here through
// ANGLE's OpenGL ES on EGL, which needs no display). On the GPU a card takes
// about a third of the time; its pixels differ from the CPU's by a level or
// two at edges and in resampled images, and are the same on every run.
const GPU_FLAGS = ['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'];

// Before Card Conjurer's scripts: the auto-frame setting; a record of which
// text box each word belongs to; coalesced redraws; and what is still to draw.
const SETUP = `
localStorage.setItem('autoFrame', '${AUTO_FRAME}');
localStorage.setItem('enableImportCollectorInfo', 'false');
window.__mtgrrDrawn = 0;
window.__mtgrrBusy = 0;
window.__mtgrrDue = { text: false, frame: false };
window.addEventListener('DOMContentLoaded', () => {
    const coalesced = (original, after) => {
        let waiting = false;
        return function () {
            if (waiting) return;
            waiting = true;
            window.__mtgrrBusy++;
            setTimeout(() => {
                waiting = false;
                try { original.call(window); } finally { window.__mtgrrBusy--; after?.(); }
            }, ${COALESCE_MS});
        };
    };
    const wrappers = {
        writeText: original => function (textObject) {
            const key = Object.keys(card.text ?? {}).find(key => card.text[key] === textObject) ?? textObject?.name ?? null;
            window.__mtgrrSource(key);
            try { return original.apply(this, arguments); } finally { window.__mtgrrSource(null); }
        },
        drawCard: original => coalesced(original, () => { window.__mtgrrDrawn = performance.now(); }),
        drawFrames: original => coalesced(original),
        // One text redraw at a time: a request while one runs runs it again
        // after, so two never clear and fill the text canvas over each other.
        drawText: original => {
            let running = null, again = false;
            const run = async () => {
                window.__mtgrrBusy++;
                try {
                    do { again = false; await original.call(window); } while (again);
                } finally { window.__mtgrrBusy--; running = null; }
            };
            return function () {
                window.__mtgrrDue.text = false;
                if (running) { again = true; return running; }
                return running = run();
            };
        },
        drawTextBuffer: () => function () {
            window.__mtgrrDue.text = true;
            clearTimeout(writingText);
            writingText = setTimeout(drawText, ${BUFFER_MS});
        },
        autoFrame: original => function () { window.__mtgrrDue.frame = false; return original.apply(this, arguments); },
        autoFrameBuffer: () => function () {
            window.__mtgrrDue.frame = true;
            clearTimeout(autoFrameTimer);
            autoFrameTimer = setTimeout(autoFrame, ${BUFFER_MS});
        }
    };
    const timer = setInterval(() => {
        for (const [name, wrap] of Object.entries(wrappers)) {
            const original = window[name];
            if (typeof original !== 'function' || original.__mtgrr) continue;
            const wrapped = wrap(original);
            wrapped.__mtgrr = true;
            window[name] = wrapped;
        }
        if (Object.keys(wrappers).every(name => window[name]?.__mtgrr)) {
            clearInterval(timer);
            window.__mtgrrReady = true;
        }
    }, 10);
});
`;

function chromium() {
    return process.env.MTGRR_CHROMIUM
        ?? path.join(os.homedir(), '.cache/ms-playwright/chromium-1248/chrome-linux64/chrome');
}

// Card Conjurer draws the set symbol after all text, so a long type line can
// run under it. This finds where the symbol's visible pixels landed on the
// card canvas, as a mark of kind 'cover' (an empty list when there are none).
const SET_SYMBOL_COVER = `(() => {
    if (!setSymbol.complete || !setSymbol.width || !setSymbol.height) return [];
    const probe = document.createElement('canvas');
    probe.width = setSymbol.width;
    probe.height = setSymbol.height;
    const context = probe.getContext('2d', { willReadFrequently: true });
    context.drawImage(setSymbol, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, probe.width, probe.height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] < 64) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    if (x1 < 0) return [];
    const zoom = card.setSymbolZoom, left = scaleX(card.setSymbolX), top = scaleY(card.setSymbolY);
    return [{ kind: 'cover', source: 'setSymbol',
              box: [left + x0 * zoom, top + y0 * zoom, left + (x1 + 1) * zoom, top + (y1 + 1) * zoom] }];
})()`;

export default class CardConjurerApp {
    errors = [];

    /** What the page and browser tried to fetch from outside, all refused. */
    get blocked() {
        return this.blocker?.blocked ?? [];
    }

    /**
     * `track: false` leaves out the canvas tracker (no marks), to time Card
     * Conjurer alone; `gpu: false` draws on the CPU.
     */
    static async launch({ root, track = true, gpu = true }) {
        const app = new CardConjurerApp();
        try {
            await app.start(root, track, gpu);
            return app;
        } catch (error) {
            await app.close();
            throw error;
        }
    }

    async start(root, track = true, gpu = true) {
        this.server = await new CardConjurerServer(root).start();
        this.blocker = await new Blocker().start();
        this.profile = await mkdtemp(path.join(os.tmpdir(), 'mtgrr-card-conjurer-'));
        const extra = process.env.MTGRR_CHROMIUM_FLAGS?.split(' ').filter(Boolean) ?? [];
        this.child = spawn(chromium(), [
            '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${this.profile}`,
            `--proxy-server=http://${this.blocker.address}`, '--proxy-bypass-list=127.0.0.1',
            '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=1400,1000',
            ...(gpu ? GPU_FLAGS : []), ...extra, 'about:blank'
        ], { stdio: 'ignore', detached: true });
        this.exited = new Promise(resolve => this.child.once('close', resolve));
        const endpoint = await waitFor(async () => {
            if (this.child.exitCode !== null) throw new Error('Chromium exited during startup');
            const text = await readFile(path.join(this.profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
            const [port, route] = text?.trim().split('\n') ?? [];
            return route ? `ws://127.0.0.1:${port}${route}` : null;
        }, 'DevTools endpoint');
        this.cdp = await Cdp.connect(endpoint);
        const { targetInfos } = await this.cdp.send('Target.getTargets');
        const page = targetInfos.find(target => target.type === 'page');
        ({ sessionId: this.session } = await this.cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true }));
        this.cdp.onEvent(message => this.observe(message));
        await this.send('Runtime.enable');
        await this.send('Page.enable');
        const tracker = track ? await readFile(TRACKER, 'utf8') : 'window.__mtgrrSource = () => {};';
        await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `${SETUP}\n${tracker}` });
        await this.send('Page.navigate', { url: `${this.server.origin}${CREATOR_PATH}` });
        await waitFor(() => this.evaluate(`typeof importCard === 'function' && card.version === 'm15Regular'
            && window.__mtgrrReady === true`), 'Card Conjurer', { timeoutMs: 60000, intervalMs: 250 });
        // Card Conjurer's fonts load when text first asks for them, and text
        // drawn before then falls back to another font; so load them all now.
        await this.evaluate(`Promise.all([...document.fonts].map(face => face.load().catch(() => null))).then(() => true)`);
        await this.settle();
    }

    send(method, params = {}) {
        return this.cdp.send(method, params, this.session);
    }

    observe({ method, params, sessionId }) {
        if (sessionId !== this.session) return;
        if (method === 'Runtime.exceptionThrown')
            this.errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    }

    async evaluate(expression) {
        const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    }

    // Waits until the art and set symbol have loaded and nothing has been
    // drawn for QUIET_MS.
    async settle(timeoutMs = 30000) {
        await waitFor(() => this.evaluate(`(() => {
            const images = [art, setSymbol, ...card.frames.flatMap(frame => [frame.image, ...(frame.masks ?? []).map(mask => mask.image)])];
            return window.__mtgrrBusy === 0 && !window.__mtgrrDue.text && !window.__mtgrrDue.frame
                && images.every(image => !image || image.complete)
                && performance.now() - window.__mtgrrDrawn > ${QUIET_MS};
        })()`), 'Card Conjurer to finish drawing', { timeoutMs, intervalMs: 50 });
    }

    /**
     * Renders one card. `scryfall` is the card as Card Conjurer imports it.
     * `pixels` are the card canvas's, as RGBA rows (what its PNG export holds).
     * @returns {Promise<{pixels: Buffer, width, height, marks, text, version, errors}>}
     */
    async render({ scryfall, art, symbol, artist = '', frame = AUTO_FRAME, info = null }) {
        const errors = this.errors.length;
        const artUrl = art ? this.server.register(art) : '/img/blank.png';
        const symbolUrl = symbol ? this.server.register(symbol) : '/img/blank.png';
        await this.evaluate(`(() => {
            document.querySelector('#autoFrame').value = ${JSON.stringify(frame)};
            importCard([${JSON.stringify(scryfall)}]);
            document.querySelector('#info-artist').value = ${JSON.stringify(artist)};
            artistEdited(${JSON.stringify(artist)});
            uploadArt(${JSON.stringify(artUrl)}, 'autoFit');
            uploadSetSymbol(${JSON.stringify(symbolUrl)}, 'resetSetSymbol');
            return true;
        })()`);
        await this.settle();
        // Collector information is drawn after the frame settles: a frame
        // pack loading resets it to the chosen style.
        if (info) {
            await this.evaluate(`(async () => {
                const info = ${JSON.stringify(info)};
                document.querySelector('#enableCollectorInfo').checked = true;
                document.querySelector('#enableNewCollectorStyle').checked = info.newStyle;
                for (const field of ['number', 'rarity', 'set', 'language', 'artist', 'year', 'note'])
                    document.querySelector('#info-' + field).value = info[field];
                await setBottomInfoStyle();
                await bottomInfoEdited();
                return true;
            })()`);
            await this.settle();
        }
        // The pixels go to the local server as they are: encoding a PNG and
        // passing it through DevTools as base64 took longer than the drawing.
        const upload = this.server.expectUpload();
        try {
            const result = await this.evaluate(`(async () => {
                const { data } = cardCanvas.getContext('2d').getImageData(0, 0, cardCanvas.width, cardCanvas.height);
                const response = await fetch(${JSON.stringify(upload.url)}, { method: 'POST', body: data });
                if (!response.ok) throw new Error('pixel upload: ' + response.status);
                return {
                    width: cardCanvas.width, height: cardCanvas.height,
                    marks: [...window.__mtgrrMarks(cardCanvas), ...${SET_SYMBOL_COVER}], version: card.version,
                    text: Object.fromEntries(Object.entries(card.text).map(([key, value]) => [key, value.text]))
                };
            })()`);
            const pixels = await upload.body;
            if (pixels.length !== result.width * result.height * 4) throw new Error(`pixel upload: ${pixels.length} bytes`);
            return { pixels, ...result, errors: this.errors.slice(errors) };
        } finally {
            upload.cancel();
        }
    }

    async close() {
        this.cdp?.close();
        if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
            try { process.kill(-this.child.pid, 'SIGKILL'); } catch { /* already gone */ }
            await this.exited;
        }
        this.server?.close();
        this.blocker?.close();
        if (this.profile) await rm(this.profile, { recursive: true, force: true });
    }
}
