function shownBounds({ data, width, height }) {
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let i = 0; i < width * height; i++) {
        if (data[i * 4 + 3] !== 255) continue;
        const x = i % width;
        const y = (i - x) / width;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
    }
    return right < 0 ? null : [left, top, right + 1, bottom + 1];
}

export function cropToShown(cut) {
    const bounds = shownBounds(cut);
    if (!bounds) return cut;
    const [left, top, right, bottom] = bounds;
    const width = right - left;
    const height = bottom - top;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        const start = ((top + y) * cut.width + left) * 4;
        data.set(cut.data.subarray(start, start + width * 4), y * width * 4);
    }
    return { data, width, height, channels: 4 };
}
