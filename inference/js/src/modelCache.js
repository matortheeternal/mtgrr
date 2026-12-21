import fs from 'node:fs/promises';
import path from 'node:path';
import { defaultCacheDirectory, modelFolder } from './cacheDirectory.js';
import { modelManifest, storedManifest } from './manifest.js';

async function folderSize(dir) {
    const names = await fs.readdir(dir, { recursive: true });
    const stats = await Promise.all(names.map(name => fs.stat(path.join(dir, name))));
    const files = stats.filter(stat => stat.isFile());
    return files.reduce((total, stat) => total + stat.size, 0);
}

async function folders(cacheDir) {
    try {
        const entries = await fs.readdir(cacheDir, { withFileTypes: true });
        return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

async function describe(name, cacheDir, current) {
    const dir = path.join(cacheDir, name);
    const manifest = await storedManifest(dir);
    const version = manifest?.version ?? null;
    return { name, version, dir, size: await folderSize(dir), current: name === current };
}

export async function listModels({ cacheDir = defaultCacheDirectory() } = {}) {
    const { name: current } = await modelManifest();
    const names = (await folders(cacheDir)).sort();
    return Promise.all(names.map(name => describe(name, cacheDir, current)));
}

export async function removeModels(name, { cacheDir } = {}) {
    const dir = modelFolder(name, cacheDir);
    const stat = await fs.stat(dir).catch(() => null);
    if (!stat?.isDirectory()) throw new Error(`No models named ${name} in the cache`);
    await fs.rm(dir, { recursive: true });
}
