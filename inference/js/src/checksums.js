import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export function sha256(bytes) {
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

export async function missingFiles(dir, manifest) {
    const missing = [];
    for (const [name, expected] of Object.entries(manifest.files))
        if (!await verified(path.join(dir, name), expected)) missing.push(name);
    return missing;
}
