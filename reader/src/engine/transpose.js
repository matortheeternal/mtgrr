const SOURCES = {
    1: (x, y, width) => [width - 1 - y, x],
    2: (x, y, width, height) => [width - 1 - x, height - 1 - y],
    3: (x, y, width, height) => [y, height - 1 - x]
};

function turnedSize({ width, height }, k) {
    return k % 2 ? [height, width] : [width, height];
}

function copyPixel(from, to, source, target, channels) {
    for (let c = 0; c < channels; c++) to[target + c] = from[source + c];
}

export function turned(image, k) {
    if (!k) return image;
    const { data, width, height, channels } = image;
    const [outWidth, outHeight] = turnedSize(image, k);
    const out = new Uint8Array(data.length);
    const source = SOURCES[k];
    for (let y = 0; y < outHeight; y++) {
        for (let x = 0; x < outWidth; x++) {
            const [sx, sy] = source(x, y, width, height);
            const target = (y * outWidth + x) * channels;
            copyPixel(data, out, (sy * width + sx) * channels, target, channels);
        }
    }
    return { data: out, width: outWidth, height: outHeight, channels };
}
