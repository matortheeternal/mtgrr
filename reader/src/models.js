import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const MANIFEST = new URL('../models.json', import.meta.url);

export async function modelManifest() {
    return JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
}

export function defaultCacheDirectory() {
    if (process.env.MTGRR_CACHE) return process.env.MTGRR_CACHE;
    const base = process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache');
    return path.join(base, 'mtgrr');
}

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

async function verified(file, expected) {
    try {
        return sha256(await fs.readFile(file)) === expected.sha256;
    } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
    }
}

async function download(url, file, expected, fetchFile) {
    const response = await fetchFile(url);
    if (!response.ok) throw new Error(`Could not download ${url}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha256(bytes) !== expected.sha256)
        throw new Error(`${url} does not match its checksum`);
    const partial = `${file}.partial`;
    await fs.writeFile(partial, bytes);
    await fs.rename(partial, file);
}

export async function downloadModels(options = {}) {
    const { cacheDir, fetch: fetchFile = globalThis.fetch } = options;
    const manifest = await modelManifest();
    const dir = path.join(cacheDir ?? defaultCacheDirectory(), manifest.name);
    await fs.mkdir(dir, { recursive: true });
    for (const [name, expected] of Object.entries(manifest.files)) {
        const file = path.join(dir, name);
        if (await verified(file, expected)) continue;
        await download(new URL(name, manifest.url).href, file, expected, fetchFile);
    }
    return dir;
}

export async function checkModels(dir) {
    const manifest = await modelManifest();
    const failed = [];
    for (const [name, expected] of Object.entries(manifest.files))
        if (!await verified(path.join(dir, name), expected)) failed.push(name);
    return failed;
}

export async function modelDirectory({ models, cacheDir, fetch } = {}) {
    if (models) return path.resolve(models);
    return downloadModels({ cacheDir, fetch });
}
