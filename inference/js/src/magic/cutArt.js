import { cropImage, resize } from '../engine/pillow.js';

export function cutArt(image, [left, top, width, height], visibility, shown) {
    const art = cropImage(image, left, top, left + width, top + height);
    const alpha = visibility && resize(visibility, width, height, 'bilinear');
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        if (alpha && alpha.data[i] < shown) continue;
        out.set(art.data.subarray(i * 3, i * 3 + 3), i * 4);
        out[i * 4 + 3] = 255;
    }
    return { data: out, width, height, channels: 4 };
}
