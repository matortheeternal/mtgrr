import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readZipEntry, zipEntries } from './zip.js';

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

async function missingFiles(dir, manifest) {
    const missing = [];
    for (const [name, expected] of Object.entries(manifest.files))
        if (!await verified(path.join(dir, name), expected)) missing.push(name);
    return missing;
}

async function downloadArchive(archive, fetchFile) {
    const response = await fetchFile(archive.url);
    if (!response.ok)
        throw new Error(`Could not download ${archive.url}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha256(bytes) !== archive.sha256)
        throw new Error(`${archive.url} does not match its checksum`);
    return bytes;
}

async function unpack(bytes, names, dir, manifest) {
    const entries = zipEntries(bytes);
    for (const name of names) {
        const entry = entries.get(name);
        if (!entry) throw new Error(`${manifest.archive.url} has no ${name}`);
        const contents = readZipEntry(bytes, entry);
        if (sha256(contents) !== manifest.files[name].sha256) {
            const where = `${name} in ${manifest.archive.url}`;
            throw new Error(`${where} does not match its checksum`);
        }
        const partial = path.join(dir, `${name}.partial`);
        await fs.writeFile(partial, contents);
        await fs.rename(partial, path.join(dir, name));
    }
}

export async function downloadModels(options = {}) {
    const { cacheDir, fetch: fetchFile = globalThis.fetch } = options;
    const manifest = options.manifest ?? await modelManifest();
    const dir = path.join(cacheDir ?? defaultCacheDirectory(), manifest.name);
    await fs.mkdir(dir, { recursive: true });
    const missing = await missingFiles(dir, manifest);
    if (!missing.length) return dir;
    const archive = await downloadArchive(manifest.archive, fetchFile);
    await unpack(archive, missing, dir, manifest);
    return dir;
}

export async function checkModels(dir) {
    return missingFiles(dir, await modelManifest());
}

export async function modelDirectory({ models, cacheDir, fetch } = {}) {
    if (models) return path.resolve(models);
    return downloadModels({ cacheDir, fetch });
}
