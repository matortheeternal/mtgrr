import { affineBicubic, pyRound, resize } from './pillow.js';

const LINE_TOP = 1.0;
const LINE_BOTTOM = 0.35;
const CORE_TOP = 0.45;
const CORE_BOTTOM = 0.05;
const SYMBOL_CORE = 0.25;
const THRESHOLD = 0.5;
const MIN_PIXELS = 6;
const MASK_CELL = 8;
const MASK_INSIDE = 0.5;
const CROP_MAX_WIDTH_RATIO = 40;
const PAD_X = 0.25;
const PAD_SYMBOL = 0.15;

export function scaledCard(image, targetWidth = 750) {
    const short = Math.min(image.width, image.height);
    const scale = targetWidth / short;
    const scaled = short === targetWidth
        ? image
        : resize(image, pyRound(image.width * scale), pyRound(image.height * scale),
                 'bicubic');
    return { image: scaled, scale };
}

export function cardTensor(scaled, multiple = 32) {
    const { data, width, height } = scaled;
    const padH = Math.ceil(height / multiple) * multiple;
    const padW = Math.ceil(width / multiple) * multiple;
    const plane = padH * padW;
    const tensor = new Float32Array(3 * plane);
    const inv255 = 1 / 255;

    for (let y = 0; y < height; y++) {
        const srcRow = y * width * 3;
        const dstRow = y * padW;
        for (let x = 0; x < width; x++) {
            const s = srcRow + x * 3;
            const d = dstRow + x;
            tensor[d] = data[s] * inv255 - 0.5;
            tensor[plane + d] = data[s + 1] * inv255 - 0.5;
            tensor[2 * plane + d] = data[s + 2] * inv255 - 0.5;
        }
    }
    return { data: tensor, dims: [1, 3, padH, padW], height, width };
}

function findRoot(parent, i) {
    let cur = i;
    while (parent[cur] !== cur) {
        parent[cur] = parent[parent[cur]];
        cur = parent[cur];
    }
    return cur;
}

function rowRuns(mask, row, width) {
    const runs = [];
    const offset = row * width;
    let x = 0;
    while (x < width) {
        while (x < width && !mask[offset + x]) x++;
        if (x >= width) break;
        const start = x;
        while (x < width && mask[offset + x]) x++;
        runs.push([start, x]);
    }
    return runs;
}

function linkRunToPrevious(index, start, end, previous, allRuns, parent) {
    for (const other of previous) {
        const prev = allRuns[other];
        if (start >= prev.end || prev.start >= end) continue;
        const a = findRoot(parent, index);
        const b = findRoot(parent, other);
        if (a !== b) parent[b] = a;
    }
}

export function components(mask, height, width) {
    const parent = [];
    const allRuns = [];
    let previous = [];

    for (let row = 0; row < height; row++) {
        const current = [];
        for (const [start, end] of rowRuns(mask, row, width)) {
            const index = allRuns.length;
            allRuns.push({ row, start, end });
            parent.push(index);
            linkRunToPrevious(index, start, end, previous, allRuns, parent);
            current.push(index);
        }
        previous = current;
    }

    const blobs = new Map();
    for (let index = 0; index < allRuns.length; index++) {
        const root = findRoot(parent, index);
        if (!blobs.has(root)) blobs.set(root, []);
        blobs.get(root).push(allRuns[index]);
    }
    return [...blobs.values()];
}

function median(values) {
    const sorted = Float64Array.from(values).sort();
    const mid = sorted.length >> 1;
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
}

function argmax(values) {
    let best = 0;
    for (let i = 1; i < values.length; i++)
        if (values[i] > values[best]) best = i;
    return best;
}

function accumulateRegionVotes(maps, pos, votes, logits) {
    const regionCount = votes.length;
    let maxLogit = -Infinity;
    for (let r = 0; r < regionCount; r++) {
        const v = maps.data[(3 + r) * maps.plane + pos];
        logits[r] = v;
        if (v > maxLogit) maxLogit = v;
    }
    let sumExp = 0;
    for (let r = 0; r < regionCount; r++) {
        logits[r] = Math.exp(logits[r] - maxLogit);
        sumExp += logits[r];
    }
    for (let r = 0; r < regionCount; r++)
        votes[r] += logits[r] / sumExp;
}

function collectBlobPixels(blob, maps, mapW, regionCount) {
    let count = 0;
    for (const run of blob) count += run.end - run.start;
    if (count < MIN_PIXELS) return null;

    const sizes = new Float64Array(count);
    const rows = new Int32Array(count);
    const offsets = new Float64Array(count);
    const votes = new Float64Array(regionCount);
    const logits = new Float64Array(regionCount);
    let idx = 0;
    let minCol = Infinity;
    let maxCol = -Infinity;

    for (const { row, start, end } of blob) {
        if (start < minCol) minCol = start;
        if (end - 1 > maxCol) maxCol = end - 1;
        for (let col = start; col < end; col++) {
            const pos = row * mapW + col;
            rows[idx] = row;
            offsets[idx] = maps.data[maps.plane + pos];
            sizes[idx] = maps.data[2 * maps.plane + pos];
            accumulateRegionVotes(maps, pos, votes, logits);
            idx++;
        }
    }
    return { count, sizes, rows, offsets, votes, minCol, maxCol };
}

function blobToLine(blob, maps, mapW, regions, stride) {
    const collected = collectBlobPixels(blob, maps, mapW, regions.length);
    if (!collected) return null;

    const { count, sizes, rows, offsets, votes, minCol, maxCol } = collected;
    const em = Math.exp(median(sizes));
    const baselines = new Float64Array(count);
    for (let i = 0; i < count; i++)
        baselines[i] = (rows[i] + 0.5) * stride + offsets[i] * em;
    const region = regions[argmax(votes)];

    return {
        baseline: median(baselines),
        left: minCol * stride,
        right: (maxCol + 1) * stride,
        em,
        region,
        symbols: region === 'cost' || region === 'chapter',
        pixels: count
    };
}

function thresholdCore(mapsData, mapW, h, w) {
    const mask = new Uint8Array(h * w);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const prob = 1 / (1 + Math.exp(-mapsData[y * mapW + x]));
            mask[y * w + x] = prob > THRESHOLD ? 1 : 0;
        }
    }
    return mask;
}

export function linesFromMaps(mapsData, dims, unpaddedH, unpaddedW, regions, stride = 2) {
    const mapH = dims[2];
    const mapW = dims[3];
    const h = Math.floor(unpaddedH / stride);
    const w = Math.floor(unpaddedW / stride);
    const mask = thresholdCore(mapsData, mapW, h, w);
    const maps = { data: mapsData, plane: mapH * mapW };
    const lines = [];

    for (const blob of components(mask, h, w)) {
        const line = blobToLine(blob, maps, mapW, regions, stride);
        if (line) lines.push(line);
    }
    lines.sort((a, b) => (a.baseline - b.baseline) || (a.left - b.left));
    return lines;
}

export function coreRows(line) {
    if (line.symbols) {
        return [
            line.baseline - (1 - SYMBOL_CORE) * line.em,
            line.baseline - SYMBOL_CORE * line.em
        ];
    }
    return [
        line.baseline - CORE_TOP * line.em,
        line.baseline - CORE_BOTTOM * line.em
    ];
}

function maskCoverage(maskRows, y0, y1, x0, x1) {
    let ones = 0;
    for (let y = y0; y < y1; y++) {
        const rowStr = maskRows[y];
        for (let x = x0; x < x1; x++)
            ones += rowStr.charCodeAt(x) === 49 ? 1 : 0;
    }
    return ones / ((y1 - y0) * (x1 - x0));
}

export function keepByMask(lines, maskRows) {
    if (!maskRows) return lines;
    const gridH = maskRows.length;
    const gridW = gridH > 0 ? maskRows[0].length : 0;
    const kept = [];

    for (const line of lines) {
        const [top, bottom] = coreRows(line);
        const y0 = Math.max(Math.floor(top / MASK_CELL), 0);
        const y1 = Math.min(Math.floor(bottom / MASK_CELL) + 1, gridH);
        const x0 = Math.max(Math.floor(line.left / MASK_CELL), 0);
        const x1 = Math.min(Math.floor(line.right / MASK_CELL) + 1, gridW);
        if (y1 <= y0 || x1 <= x0) continue;
        if (maskCoverage(maskRows, y0, y1, x0, x1) >= MASK_INSIDE) kept.push(line);
    }
    return kept;
}

export function rescaleLine(line, factor) {
    return {
        ...line,
        baseline: line.baseline * factor,
        left: line.left * factor,
        right: line.right * factor,
        em: line.em * factor
    };
}

export function cropLineSpec(line) {
    if (line.symbols) {
        return {
            box: [line.left, line.baseline - line.em, line.right, line.baseline],
            fontSize: null
        };
    }
    return {
        box: [
            line.left,
            line.baseline - LINE_TOP * line.em,
            line.right,
            line.baseline + LINE_BOTTOM * line.em
        ],
        fontSize: line.em
    };
}

function paddedCropRect(spec) {
    const [rawL, rawT, rawR, rawB] = spec.box;
    if (spec.fontSize) {
        const pad = PAD_X * spec.fontSize;
        return [rawL - pad, rawT, rawR + pad, rawB];
    }
    const pad = PAD_SYMBOL * (rawB - rawT);
    return [rawL - pad, rawT - pad, rawR + pad, rawB + pad];
}

export function cutLineCrop(image, line, height = 48) {
    const [left, top, right, bottom] = paddedCropRect(cropLineSpec(line));
    const maxW = height * CROP_MAX_WIDTH_RATIO;
    const width = Math.max(
        1, Math.min(maxW, pyRound(height * (right - left) / (bottom - top)))
    );
    const sx = (right - left) / width;
    const sy = (bottom - top) / height;
    return affineBicubic(image, width, height, [sx, 0, left, 0, sy, top]);
}
