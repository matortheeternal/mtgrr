import fs from 'node:fs/promises';
import path from 'node:path';

const NO_MAPS = { shown: 255, maps: [] };

async function readIndex(dir) {
    try {
        return JSON.parse(await fs.readFile(path.join(dir, 'art.json'), 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return NO_MAPS;
        throw error;
    }
}

function firstChannel({ data, width, height, channels }) {
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) gray[i] = data[i * channels];
    return { data: gray, width, height, channels: 1 };
}

export async function loadArtMaps(dir, decodeImage) {
    const index = await readIndex(dir);
    const templates = {};
    for (const { template, slot, box, file } of index.maps) {
        const map = firstChannel(await decodeImage(path.join(dir, file)));
        (templates[template] ??= []).push({ slot, box, map });
    }
    return { shown: index.shown, templates };
}
