// Assigns art to designs from a local pool of art images.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { sha256 } from '../../lib/hash.js';
import { readImageSize } from '../../lib/imageSize.js';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);

// Image fields Card Magician stores as files next to the card YAML, and the
// suffix of each file name (CardImageFileDefinition in MagicCard.js).
export const ART_SUFFIXES = {
    'front.artImage': '',
    'back.artImage': ' - Back',
    'front.top.artImage': ' - Top',
    'front.bottom.artImage': ' - Bottom'
};

export async function listArt(directory) {
    const entries = await readdir(directory);
    return entries
        .filter(name => IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase()))
        .sort()
        .map(name => path.join(directory, name));
}

export function pickArt(pool, designId, seed, slot = 'front.artImage') {
    const key = slot === 'front.artImage' ? designId : `${designId}:${slot}`;
    const index = parseInt(sha256(`${seed}:art:${key}`).slice(0, 8), 16) % pool.length;
    return pool[index];
}

/** Picks art for each of a design's art slots. */
export function pickArtSlots(pool, design, seed) {
    return Object.fromEntries(design.artSlots.map(slot => {
        return [slot, pickArt(pool, design.id, seed, slot)];
    }));
}

/**
 * Card Magician stretches the crop rectangle to fill the art box. The full
 * image is used as the crop, which suits art crops cut from M15 art boxes.
 */
export async function artImageField(filePath) {
    const size = await readImageSize(filePath);
    if (!size) throw new Error(`Cannot read image size: ${filePath}`);
    return {
        __type: 'image',
        width: size.width,
        height: size.height,
        cropWidth: size.width,
        cropHeight: size.height,
        xOffset: 0,
        yOffset: 0
    };
}
