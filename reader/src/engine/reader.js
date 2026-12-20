const BATCH_SIZE = 256;

function stripSpaces(text) {
    let start = 0;
    let end = text.length;
    while (start < end && text.charCodeAt(start) === 32) start++;
    while (end > start && text.charCodeAt(end - 1) === 32) end--;
    return text.slice(start, end);
}

function argmaxFrame(logits, base, numClasses) {
    let best = 0;
    let bestVal = logits[base];
    for (let c = 1; c < numClasses; c++) {
        const v = logits[base + c];
        if (v > bestVal) {
            bestVal = v;
            best = c;
        }
    }
    return best;
}

function greedyDecodeRow(logits, rowOffset, frames, numClasses, tokens, blank) {
    let text = '';
    let prev = blank;
    for (let t = 0; t < frames; t++) {
        const best = argmaxFrame(logits, rowOffset + t * numClasses, numClasses);
        if (best !== prev && best !== blank) text += tokens[best];
        prev = best;
    }
    return stripSpaces(text);
}

function copyCropIntoBatch(crop, buffer, base, plane, maxWidth) {
    const { data, width, height } = crop;
    const inv255 = 1 / 255;
    for (let y = 0; y < height; y++) {
        const srcRow = y * width * 3;
        const dstRow = y * maxWidth;
        for (let x = 0; x < width; x++) {
            const s = srcRow + x * 3;
            const d = dstRow + x;
            buffer[base + d] = data[s] * inv255 - 0.5;
            buffer[base + plane + d] = data[s + 1] * inv255 - 0.5;
            buffer[base + 2 * plane + d] = data[s + 2] * inv255 - 0.5;
        }
    }
}

function buildBatchTensor(crops, batch, height, maxWidth, ort) {
    const batchLen = batch.length;
    const plane = height * maxWidth;
    const imageStride = 3 * plane;
    const buffer = new Float32Array(batchLen * imageStride);

    for (let pos = 0; pos < batchLen; pos++)
        copyCropIntoBatch(crops[batch[pos]], buffer, pos * imageStride, plane, maxWidth);
    return new ort.Tensor('float32', buffer, [batchLen, 3, height, maxWidth]);
}

function maxCropWidth(crops, batch) {
    let maxW = 0;
    for (const i of batch)
        if (crops[i].width > maxW) maxW = crops[i].width;
    return maxW;
}

export async function readLineCrops(session, crops, readerConfig, ort) {
    if (!crops.length) return [];
    const { tokens, height, stride, blank = 0 } = readerConfig;
    const order = crops.map((_, i) => i).sort((a, b) => crops[a].width - crops[b].width);
    const texts = new Array(crops.length);
    const inputName = session.inputNames[0];
    const outputName = session.outputNames[0];

    for (let start = 0; start < order.length; start += BATCH_SIZE) {
        const batch = order.slice(start, start + BATCH_SIZE);
        const maxWidth = maxCropWidth(crops, batch);
        const tensor = buildBatchTensor(crops, batch, height, maxWidth, ort);
        const result = await session.run({ [inputName]: tensor });
        const out = result[outputName];
        const [, maxFrames, numClasses] = out.dims;
        const rowStride = maxFrames * numClasses;

        for (let pos = 0; pos < batch.length; pos++) {
            const i = batch[pos];
            const frames = Math.min(maxFrames, Math.floor(crops[i].width / stride));
            texts[i] = greedyDecodeRow(
                out.data, pos * rowStride, frames, numClasses, tokens, blank
            );
        }
    }
    return texts;
}
