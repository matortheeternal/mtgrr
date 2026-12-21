function neighbors(i, width, height) {
    const x = i % width;
    const found = [];
    if (x > 0) found.push(i - 1);
    if (x < width - 1) found.push(i + 1);
    if (i >= width) found.push(i - width);
    if (i < (height - 1) * width) found.push(i + width);
    return found;
}

function onEdge(rgba, i, width, height) {
    const x = i % width;
    if (x === 0 || x === width - 1 || i < width || i >= (height - 1) * width) return true;
    return rgba[i * 4 - 1] !== 255 || rgba[i * 4 + 7] !== 255
        || rgba[(i - width) * 4 + 3] !== 255 || rgba[(i + width) * 4 + 3] !== 255;
}

function nextLevel(rgba, level, width, height) {
    const next = new Set();
    for (const i of level) {
        const shown = neighbors(i, width, height).filter(n => rgba[n * 4 + 3] === 255);
        for (const n of shown) next.add(n);
    }
    return next;
}

export function trimEdges(rgba, width, height, margin) {
    let level = [];
    for (let i = 0; i < width * height; i++)
        if (rgba[i * 4 + 3] === 255 && onEdge(rgba, i, width, height)) level.push(i);
    for (let pass = 0; pass < margin; pass++) {
        for (const i of level) rgba.fill(0, i * 4, i * 4 + 4);
        level = nextLevel(rgba, level, width, height);
    }
    return rgba;
}
