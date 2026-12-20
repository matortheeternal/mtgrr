const PRECISION_BITS = 22;
const FIXED_SCALE = 1 << PRECISION_BITS;
const HALF_FIXED = 1 << (PRECISION_BITS - 1);

export function pyRound(value) {
    const floor = Math.floor(value);
    const diff = value - floor;
    if (diff < 0.5) return floor;
    if (diff > 0.5) return floor + 1;
    return floor % 2 === 0 ? floor : floor + 1;
}

function bicubicWeight(x) {
    const a = -0.5;
    const ax = Math.abs(x);
    if (ax < 1.0) return ((a + 2.0) * ax - (a + 3.0)) * ax * ax + 1.0;
    if (ax < 2.0) return (((ax - 5.0) * ax + 8.0) * ax - 4.0) * a;
    return 0.0;
}

function bilinearWeight(x) {
    const ax = Math.abs(x);
    return ax < 1.0 ? 1.0 - ax : 0.0;
}

function boxWeight(x) {
    return x > -0.5 && x <= 0.5 ? 1.0 : 0.0;
}

const FILTERS = {
    bicubic: { fn: bicubicWeight, support: 2.0 },
    bilinear: { fn: bilinearWeight, support: 1.0 },
    box: { fn: boxWeight, support: 0.5 }
};

function computeCoefficients(inSize, outSize, kind) {
    const { fn, support: baseSupport } = FILTERS[kind];
    const scale = inSize / outSize;
    const filterScale = Math.max(scale, 1.0);
    const support = baseSupport * filterScale;
    const coeffs = new Array(outSize);

    for (let out = 0; out < outSize; out++) {
        const center = (out + 0.5) * scale;
        const low = Math.max(Math.trunc(center - support + 0.5), 0);
        const high = Math.min(Math.trunc(center + support + 0.5), inSize);
        const count = high - low;
        const weights = new Float64Array(count);
        let total = 0.0;
        for (let i = 0; i < count; i++) {
            const w = fn((i + low - center + 0.5) / filterScale);
            weights[i] = w;
            total += w;
        }
        const fixed = new Int32Array(count);
        for (let i = 0; i < count; i++) {
            const w = total !== 0.0 ? weights[i] / total : weights[i];
            fixed[i] = Math.trunc(w * FIXED_SCALE + (w >= 0 ? 0.5 : -0.5));
        }
        coeffs[out] = { low, fixed };
    }
    return coeffs;
}

function clampByte(value) {
    if (value <= 0) return 0;
    if (value >= 255) return 255;
    return value;
}

function resampleHorizontalPixel(data, inRow, low, fixed, channels, out, outBase) {
    for (let c = 0; c < channels; c++) {
        let sum = HALF_FIXED;
        for (let k = 0; k < fixed.length; k++)
            sum += fixed[k] * data[inRow + (low + k) * channels + c];
        out[outBase + c] = clampByte(Math.floor(sum / FIXED_SCALE));
    }
}

function resampleHorizontal(image, outWidth, kind) {
    const { data, width, height, channels } = image;
    const coeffs = computeCoefficients(width, outWidth, kind);
    const out = new Uint8Array(height * outWidth * channels);

    for (let y = 0; y < height; y++) {
        const inRow = y * width * channels;
        const outRow = y * outWidth * channels;
        for (let x = 0; x < outWidth; x++) {
            const { low, fixed } = coeffs[x];
            resampleHorizontalPixel(
                data, inRow, low, fixed, channels, out, outRow + x * channels
            );
        }
    }
    return { data: out, width: outWidth, height, channels };
}

function resampleVerticalRow(data, rowStride, low, fixed, out, outRow) {
    for (let i = 0; i < rowStride; i++) {
        let sum = HALF_FIXED;
        for (let k = 0; k < fixed.length; k++)
            sum += fixed[k] * data[(low + k) * rowStride + i];
        out[outRow + i] = clampByte(Math.floor(sum / FIXED_SCALE));
    }
}

function resampleVertical(image, outHeight, kind) {
    const { data, width, height, channels } = image;
    const coeffs = computeCoefficients(height, outHeight, kind);
    const rowStride = width * channels;
    const out = new Uint8Array(outHeight * rowStride);

    for (let y = 0; y < outHeight; y++) {
        const { low, fixed } = coeffs[y];
        resampleVerticalRow(data, rowStride, low, fixed, out, y * rowStride);
    }
    return { data: out, width, height: outHeight, channels };
}

export function resize(image, width, height, kind) {
    if (image.width === width && image.height === height)
        return { ...image, data: image.data.slice() };
    let current = image;
    if (current.width !== width)
        current = resampleHorizontal(current, width, kind);
    if (current.height !== height)
        current = resampleVertical(current, height, kind);
    return current;
}

function cubicSample(v1, v2, v3, v4, d) {
    const p1 = v2;
    const p2 = -v1 + v3;
    const p3 = 2 * (v1 - v2) + v3 - v4;
    const p4 = -v1 + v2 - v3 + v4;
    return p1 + d * (p2 + d * (p3 + d * p4));
}

function clampIndex(value, max) {
    if (value < 0) return 0;
    if (value > max) return max;
    return value;
}

function truncateByte(val) {
    if (val <= 0.0) return 0;
    if (val >= 255.0) return 255;
    return Math.trunc(val);
}

function sampleRowCubic(data, rowOff, cols, channels, dx) {
    return cubicSample(
        data[rowOff + cols[0] * channels],
        data[rowOff + cols[1] * channels],
        data[rowOff + cols[2] * channels],
        data[rowOff + cols[3] * channels],
        dx
    );
}

function sampleAffinePixel(image, xIn, yIn, out, outBase, rowVals) {
    const { data, width: inW, height: inH, channels } = image;
    const xAdj = xIn - 0.5;
    const yAdj = yIn - 0.5;
    const xFloor = Math.floor(xAdj);
    const yFloor = Math.floor(yAdj);
    const dx = xAdj - xFloor;
    const dy = yAdj - yFloor;
    const x0 = xFloor - 1;
    const y0 = yFloor - 1;
    const maxX = inW - 1;
    const maxY = inH - 1;
    const cols = [
        clampIndex(x0, maxX),
        clampIndex(x0 + 1, maxX),
        clampIndex(x0 + 2, maxX),
        clampIndex(x0 + 3, maxX)
    ];

    for (let ch = 0; ch < channels; ch++) {
        const yFirst = clampIndex(y0, maxY) * inW * channels + ch;
        rowVals[0] = sampleRowCubic(data, yFirst, cols, channels, dx);
        for (let k = 1; k < 4; k++) {
            const yk = y0 + k;
            rowVals[k] = yk >= 0 && yk < inH
                ? sampleRowCubic(data, yk * inW * channels + ch, cols, channels, dx)
                : rowVals[k - 1];
        }
        const val = cubicSample(rowVals[0], rowVals[1], rowVals[2], rowVals[3], dy);
        out[outBase + ch] = truncateByte(val);
    }
}

function sampleAffineRow(image, y, outWidth, affineData, out, rowVals) {
    const [a, b, c, d, e, f] = affineData;
    const { width: inW, height: inH, channels } = image;
    const ys = y + 0.5;
    for (let x = 0; x < outWidth; x++) {
        const xs = x + 0.5;
        const xIn = a * xs + b * ys + c;
        const yIn = d * xs + e * ys + f;
        if (xIn < 0.0 || xIn >= inW || yIn < 0.0 || yIn >= inH) continue;
        sampleAffinePixel(
            image, xIn, yIn, out, (y * outWidth + x) * channels, rowVals
        );
    }
}

export function affineBicubic(image, outWidth, outHeight, affineData) {
    const out = new Uint8Array(outHeight * outWidth * image.channels);
    const rowVals = new Float64Array(4);
    for (let y = 0; y < outHeight; y++)
        sampleAffineRow(image, y, outWidth, affineData, out, rowVals);
    return { data: out, width: outWidth, height: outHeight, channels: image.channels };
}

export function cropImage(image, left, top, right, bottom) {
    const outW = right - left;
    const outH = bottom - top;
    const { data, width, height, channels } = image;
    const out = new Uint8Array(outH * outW * channels);
    const srcX0 = Math.max(0, left);
    const srcY0 = Math.max(0, top);
    const srcX1 = Math.min(width, right);
    const srcY1 = Math.min(height, bottom);

    if (srcX1 <= srcX0 || srcY1 <= srcY0)
        return { data: out, width: outW, height: outH, channels };

    const copyBytes = (srcX1 - srcX0) * channels;
    for (let y = srcY0; y < srcY1; y++) {
        const srcStart = (y * width + srcX0) * channels;
        const dstStart = ((y - top) * outW + (srcX0 - left)) * channels;
        out.set(data.subarray(srcStart, srcStart + copyBytes), dstStart);
    }
    return { data: out, width: outW, height: outH, channels };
}

export function fillRect(image, [x0, y0, x1, y1], [r, g, b]) {
    const out = image.data.slice();
    const { width, height, channels } = image;
    const startX = Math.max(0, x0);
    const startY = Math.max(0, y0);
    const endX = Math.min(width, x1);
    const endY = Math.min(height, y1);
    for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
            const idx = (y * width + x) * channels;
            out[idx] = r;
            out[idx + 1] = g;
            out[idx + 2] = b;
        }
    }
    return { data: out, width, height, channels };
}
