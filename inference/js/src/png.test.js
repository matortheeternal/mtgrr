import { describe, it } from 'node:test';
import sharp from 'sharp';
import { expect } from './testing/expect.js';
import { encodePng } from './png.js';

async function decoded(png) {
    const raw = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = raw.info;
    return { data: [...raw.data], width, height, channels };
}

describe('encodePng', () => {
    it('writes RGBA and RGB images that decode to the same pixels', async () => {
        const images = [
            {
                data: [255, 0, 0, 255, 0, 255, 0, 0, 1, 2, 3, 128, 250, 5, 9, 7],
                channels: 4
            },
            { data: [255, 0, 0, 0, 255, 0, 1, 2, 3, 250, 5, 9], channels: 3 }
        ];
        for (const { data, channels } of images) {
            const image = { data: Uint8Array.from(data), width: 2, height: 2, channels };
            expect(await decoded(encodePng(image))).toEqual({ ...image, data });
        }
    });
});
