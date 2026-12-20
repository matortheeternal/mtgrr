import { cropImage, fillRect, pyRound, resize } from './pillow.js';

const RARITY_MASK_TOP = -56;
const RARITY_MASK_BOTTOM = 28;
const MASK_GRAY = [128, 128, 128];
const BLANK_TYPE_BELOW_NAME = 534;

function minBaselineFor(lines, region, scale) {
    let best = Infinity;
    for (const line of lines) {
        if (line.region !== region) continue;
        const y = line.baseline * scale;
        if (y < best) best = y;
    }
    return best;
}

export function findAnchors(lines, scale = 1.0) {
    const anchors = {};
    for (const region of ['type', 'name']) {
        const best = minBaselineFor(lines, region, scale);
        if (best < Infinity) anchors[region] = best;
    }
    if (anchors.type === undefined && anchors.name !== undefined)
        anchors.type = anchors.name + BLANK_TYPE_BELOW_NAME;
    return anchors;
}

function cutWindow(scaled, windowSpec, anchor, margin) {
    const [x0, x1] = windowSpec.x;
    const [y0, y1] = windowSpec.y;
    let pixels = cropImage(
        scaled, x0, pyRound(anchor + y0), x1, pyRound(anchor + y1)
    );
    if (windowSpec.scale) {
        pixels = resize(
            pixels,
            Math.floor(pixels.width / windowSpec.scale),
            Math.floor(pixels.height / windowSpec.scale),
            'box'
        );
    }
    return cropImage(
        pixels,
        margin.x,
        margin.y,
        pixels.width - margin.x,
        pixels.height - margin.y
    );
}

function cutWindows(scaled, anchors, visualConfig, kinds) {
    const { windows, margin, outputs } = visualConfig;
    const inputs = {};
    for (const kind of kinds) {
        const spec = windows[kind];
        if (!Object.hasOwn(outputs, kind)) continue;
        if (anchors[spec.anchor] === undefined) continue;
        inputs[kind] = cutWindow(scaled, spec, anchors[spec.anchor], margin);
    }
    return inputs;
}

export function windowInputs(view, lines, visualConfig, { scale = 1.0, kinds } = {}) {
    const anchors = findAnchors(lines, scale);
    const regions = new Set(lines.map(line => line.region));
    const anchored = Object.keys(visualConfig.windows)
        .filter(kind => regions.has(visualConfig.windows[kind].anchor));
    const wanted = kinds ? anchored.filter(kind => kinds.includes(kind)) : anchored;
    return cutWindows(view, anchors, visualConfig, wanted);
}

export function extractVisualInputs(scaled, lines, visualConfig) {
    const anchors = findAnchors(lines, 1.0);
    const { windows, margin, thumb } = visualConfig;
    const inputs = cutWindows(scaled, anchors, visualConfig, Object.keys(windows));

    let thumbSource = scaled;
    if (anchors.type !== undefined) {
        const [rx0, rx1] = windows.rarity.x;
        const y = anchors.type;
        thumbSource = fillRect(
            scaled,
            [
                rx0 + margin.x,
                pyRound(y + RARITY_MASK_TOP),
                rx1 - margin.x,
                pyRound(y + RARITY_MASK_BOTTOM)
            ],
            MASK_GRAY
        );
    }
    inputs.thumb = resize(thumbSource, thumb.width, thumb.height, 'box');
    return inputs;
}

const INPUT_ARRAYS = { uint8: Uint8Array, float32: Float32Array };

function hwcToNchw(image, type) {
    const { data, width, height } = image;
    const plane = width * height;
    const out = new INPUT_ARRAYS[type](3 * plane);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const s = (y * width + x) * 3;
            const d = y * width + x;
            out[d] = data[s];
            out[plane + d] = data[s + 1];
            out[2 * plane + d] = data[s + 2];
        }
    }
    return out;
}

function argmaxSlice(values, start, end) {
    let best = start;
    for (let i = start + 1; i < end; i++)
        if (values[i] > values[best]) best = i;
    return best - start;
}

function decodeFrame(row, start, visualConfig) {
    const { frames = [], frameColors = [] } = visualConfig;
    const result = {};
    if (row.length >= start + frames.length && frames.length)
        result.frame = frames[argmaxSlice(row, start, start + frames.length)];
    const colorStart = start + frames.length;
    if (frameColors.length && row.length === colorStart + frameColors.length)
        result.frameColor = Array.from(row.slice(colorStart), v => (v > 0 ? 1 : 0));
    return result;
}

function decodeThumb(row, visualConfig) {
    const { renderers, layouts } = visualConfig;
    const rLen = renderers.length;
    const lLen = layouts.length;
    const result = {
        renderer: renderers[argmaxSlice(row, 0, rLen)],
        layout: layouts[argmaxSlice(row, rLen, rLen + lLen)]
    };
    if (row.length > rLen + lLen)
        result.clear = row[rLen + lLen] > 0 ? 1 : 0;
    return { ...result, ...decodeFrame(row, rLen + lLen + 1, visualConfig) };
}

function softmaxConfidence(row) {
    const top = Math.max(...row);
    let total = 0;
    for (const value of row) total += Math.exp(value - top);
    return Math.round(1e4 / total) / 1e4;
}

function decodeTask(task, row, visualConfig) {
    if (task === 'thumb') return decodeThumb(row, visualConfig);
    if (task === 'rarity') {
        return {
            rarity: visualConfig.rarities[argmaxSlice(row, 0, row.length)],
            rarityConfidence: softmaxConfidence(row)
        };
    }
    if (task === 'indicator')
        return { indicator: Array.from(row, v => (v > 0 ? 1 : 0)) };
    if (task === 'face')
        return { face: visualConfig.faces[argmaxSlice(row, 0, row.length)] };
    if (task === 'watermark')
        return { watermark: visualConfig.watermarks[argmaxSlice(row, 0, row.length)] };
    return {};
}

export async function runVisualModels(sessions, inputs, visualConfig, ort) {
    const seen = {};
    for (const [task, session] of Object.entries(sessions)) {
        const img = inputs[task];
        if (!img) continue;
        const { name: inputName, type } = session.inputMetadata[0];
        const tensor = new ort.Tensor(
            type, hwcToNchw(img, type), [1, 3, img.height, img.width]
        );
        const output = await session.run({ [inputName]: tensor });
        const row = output[session.outputNames[0]].data;
        Object.assign(seen, decodeTask(task, row, visualConfig));
    }
    return seen;
}
