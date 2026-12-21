import fs from 'node:fs/promises';
import path from 'node:path';
import { modelFolder } from './cacheDirectory.js';
import { missingFiles, sha256 } from './checksums.js';
import { modelManifest, storedManifest, storeManifest } from './manifest.js';
import { readZipEntry, zipEntries } from './zip.js';

export { defaultCacheDirectory } from './cacheDirectory.js';
export { modelManifest } from './manifest.js';
export { listModels, removeModels } from './modelCache.js';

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
        await fs.mkdir(path.dirname(partial), { recursive: true });
        await fs.writeFile(partial, contents);
        await fs.rename(partial, path.join(dir, name));
    }
}

export async function downloadModels(options = {}) {
    const { cacheDir, fetch: fetchFile = globalThis.fetch } = options;
    const manifest = options.manifest ?? await modelManifest();
    const dir = modelFolder(manifest.name, cacheDir);
    await fs.mkdir(dir, { recursive: true });
    const missing = await missingFiles(dir, manifest);
    if (missing.length) {
        const archive = await downloadArchive(manifest.archive, fetchFile);
        await unpack(archive, missing, dir, manifest);
    }
    await storeManifest(dir, manifest);
    return dir;
}

export async function checkModels(dir) {
    const manifest = await storedManifest(dir) ?? await modelManifest();
    return missingFiles(dir, manifest);
}

async function cachedManifest(name, cacheDir) {
    const manifest = await modelManifest();
    if (name === manifest.name) return manifest;
    const stored = await storedManifest(modelFolder(name, cacheDir));
    if (!stored) throw new Error(`No models named ${name} in the cache`);
    return stored;
}

export async function modelDirectory(options = {}) {
    const { models, modelName, cacheDir, fetch } = options;
    if (models) return path.resolve(models);
    if (!modelName) return downloadModels({ cacheDir, fetch });
    const manifest = await cachedManifest(modelName, cacheDir);
    return downloadModels({ cacheDir, fetch, manifest });
}
