import os from 'node:os';
import path from 'node:path';

const FOLDER_NAME = /^(?!\.{1,2}$)[\w.-]+$/;

export function defaultCacheDirectory() {
    if (process.env.MTGRR_CACHE) return process.env.MTGRR_CACHE;
    const base = process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache');
    return path.join(base, 'mtgrr');
}

export function modelFolder(name, cacheDir) {
    if (!FOLDER_NAME.test(name ?? ''))
        throw new Error(`${name} is not a model folder name`);
    return path.join(cacheDir ?? defaultCacheDirectory(), name);
}
