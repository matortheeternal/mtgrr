// Runs Card Magician headlessly and drives it the way a user would: the
// project is opened from the command line and exported with the Export All
// hotkey. The page is controlled over the Chrome DevTools Protocol.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Cdp from '../../lib/cdp.js';
import { waitFor } from '../../lib/wait.js';
import { groupCpuSeconds } from '../../lib/processCpu.js';
import { electronBinary } from './provenance.js';

const APP_ORIGIN = 'cm-app://app/';
const MAX_OUTPUT = 64 * 1024;
const MAX_ERRORS = 100;
const EXPORT_FAILURE = 'Error during export';

// Wraps saveExportInfo, which runExport calls after the last output is written,
// so the harness knows when the export has finished.
//
// The app's own interface is hidden first: nobody sees it, and every frame
// the export renders would otherwise paint it again (about 6% of export CPU
// time). Cards are exported from a container of their own, outside <main>.
const START_EXPORT = `(() => {
    const hide = document.createElement('style');
    hide.textContent = 'main, cm-mobile-menu, cm-mobile-actions, cm-floating-status '
        + '{ visibility: hidden !important; }';
    document.head.append(hide);
    const project = window.activeProject;
    const saveExportInfo = project.saveExportInfo;
    window.mtgrrExport = { done: false };
    globalThis.mtgrrExportedFaces = 0;
    project.saveExportInfo = async function (...args) {
        const result = await saveExportInfo.apply(this, args);
        window.mtgrrExport.done = true;
        return result;
    };
    document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'A', code: 'KeyA', ctrlKey: true, shiftKey: true,
        bubbles: true, cancelable: true
    }));
    return true;
})()`;

const EXPORT_STATE = `({
    done: window.mtgrrExport?.done === true,
    faces: globalThis.mtgrrExportedFaces ?? 0
})`;

function describeRemoteValue(value) {
    return value.description ?? value.value ?? value.type;
}

// Electron runs in its own process group so the whole tree can be killed.
// Kill any that are still running if the harness itself exits.
const running = new Set();

function killGroup(child) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
        if (error.code !== 'ESRCH') throw error;
    }
}

process.on('exit', () => {
    for (const child of running) killGroup(child);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => process.exit(130));
}

export default class CardMagicianApp {
    output = '';
    errors = [];

    constructor({ root, extensionsDir, projectFile, imageCacheDir, electronFlags = [] }) {
        this.root = root;
        this.extensionsDir = extensionsDir;
        this.projectFile = projectFile;
        this.imageCacheDir = imageCacheDir;
        this.electronFlags = electronFlags;
    }

    static async launch(options) {
        const app = new CardMagicianApp(options);
        try {
            await app.start();
            return app;
        } catch (error) {
            await app.close();
            error.message += `\n${app.output}`;
            throw error;
        }
    }

    get args() {
        return [
            this.root,
            `--profile=${this.profile}`,
            '--app-id=cardmagician.mtgrr',
            '--remote-debugging-port=0',
            '--no-extension-update-check',
            `--extensions-dir=${this.extensionsDir}`,
            ...(this.imageCacheDir ? [`--image-cache-dir=${this.imageCacheDir}`] : []),
            '--ozone-platform=headless',
            '--ozone-override-screen-size=1280,720',
            ...this.electronFlags,
            this.projectFile
        ];
    }

    async start() {
        this.profile = await mkdtemp(path.join(os.tmpdir(), 'mtgrr-card-magician-'));
        this.child = spawn(electronBinary(this.root), this.args, {
            cwd: this.root, detached: true, stdio: ['ignore', 'pipe', 'pipe']
        });
        running.add(this.child);
        this.exited = new Promise(resolve => {
            this.child.once('close', () => {
                running.delete(this.child);
                resolve();
            });
        });
        this.child.stdout.on('data', data => this.capture(data));
        this.child.stderr.on('data', data => this.capture(data));
        const endpoint = await waitFor(() => this.debuggerEndpoint(), 'DevTools endpoint');
        this.cdp = await Cdp.connect(endpoint);
        this.cdp.onEvent(message => this.observe(message));
        this.session = await waitFor(() => this.attachPage(), 'Card Magician window');
        await this.cdp.send('Runtime.enable', {}, this.session);
    }

    capture(data) {
        this.output = (this.output + data).slice(-MAX_OUTPUT);
    }

    recordError(message) {
        if (this.errors.length < MAX_ERRORS) this.errors.push(message);
    }

    observe({ method, params, sessionId }) {
        if (sessionId !== this.session) return;
        if (method === 'Runtime.exceptionThrown') {
            const details = params.exceptionDetails;
            this.recordError(details.exception?.description ?? details.text);
        }
        if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
            this.recordError(params.args.map(describeRemoteValue).join(' '));
    }

    async debuggerEndpoint() {
        if (this.child.exitCode !== null) throw new Error('Card Magician exited during startup');
        try {
            const text = await readFile(path.join(this.profile, 'DevToolsActivePort'), 'utf8');
            const [port, endpoint] = text.trim().split('\n');
            return endpoint ? `ws://127.0.0.1:${port}${endpoint}` : null;
        } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
        }
    }

    async attachPage() {
        const { targetInfos } = await this.cdp.send('Target.getTargets');
        const page = targetInfos.find(target => {
            return target.type === 'page' && target.url.startsWith(APP_ORIGIN);
        });
        if (!page) return null;
        const { sessionId } = await this.cdp.send('Target.attachToTarget', {
            targetId: page.targetId, flatten: true
        });
        return sessionId;
    }

    async evaluate(expression) {
        const { result, exceptionDetails } = await this.cdp.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true
        }, this.session);
        if (exceptionDetails)
            throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    }

    async waitForProject(cardCount, timeoutMs) {
        const expression = `(() => {
            const project = window.activeProject;
            return Boolean(project?.folderPath) && project.cards.length === ${cardCount};
        })()`;
        await waitFor(() => this.evaluate(expression), `project with ${cardCount} cards`,
            { timeoutMs, intervalMs: 250 });
    }

    throwIfExportFailed() {
        const failure = this.errors.find(error => error.includes(EXPORT_FAILURE));
        if (failure) throw new Error(failure);
    }

    async exportAll(timeoutMs, onProgress = () => {}) {
        await this.evaluate(START_EXPORT);
        await waitFor(async () => {
            this.throwIfExportFailed();
            const state = await this.evaluate(EXPORT_STATE);
            onProgress(state.faces);
            return state.done;
        }, 'export to finish', { timeoutMs, intervalMs: 250 });
    }

    // CPU seconds used so far by Card Magician's processes (null off Linux).
    cpuSeconds() {
        return groupCpuSeconds(this.child.pid);
    }

    async close() {
        this.cdp?.close();
        if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
            killGroup(this.child);
            await this.exited;
        }
        if (this.profile) await rm(this.profile, { recursive: true, force: true });
    }
}
