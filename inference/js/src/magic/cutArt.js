import { cropImage, resize } from '../engine/pillow.js';
import { cropToShown } from './cropToShown.js';
import { trimEdges } from './trimEdges.js';

const EDGE = 2;

export function cutArt(image, [left, top, width, height], visibility, shown) {
    const art = cropImage(image, left, top, left + width, top + height);
    const alpha = visibility && resize(visibility, width, height, 'bilinear');
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        if (alpha && alpha.data[i] < shown) continue;
        out.set(art.data.subarray(i * 3, i * 3 + 3), i * 4);
        out[i * 4 + 3] = 255;
    }
    if (!visibility) return { data: out, width, height, channels: 4 };
    const margin = Math.max(1, Math.round(EDGE * width / visibility.width));
    trimEdges(out, width, height, margin);
    return cropToShown({ data: out, width, height, channels: 4 });
}
