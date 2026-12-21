import fs from 'node:fs/promises';
import path from 'node:path';

const MANIFEST = new URL('../models.json', import.meta.url);
export const MANIFEST_FILE = 'models.json';

export async function modelManifest() {
    return JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
}

export async function storedManifest(dir) {
    try {
        return JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

export async function storeManifest(dir, manifest) {
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    const file = path.join(dir, MANIFEST_FILE);
    const current = await fs.readFile(file, 'utf8').catch(() => null);
    if (current === text) return;
    await fs.writeFile(`${file}.partial`, text);
    await fs.rename(`${file}.partial`, file);
}
