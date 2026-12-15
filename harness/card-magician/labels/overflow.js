// Finds text drawn outside the module that laid it out, such as rules text too
// long for its box spilling onto the type line. Card Magician exports such
// cards as they are, but a designer would not, so they are flagged.

// Ink can overhang a box legitimately (an italic f, a glyph at the right
// margin), so a glyph counts as outside only when the center of its ink is.
function inkCenter(glyph) {
    const [left, right, ascent, descent] = glyph.ink;
    const [a, b, c, d, e, f] = glyph.matrix;
    const x = glyph.x + (right - left) / 2;
    const y = glyph.y + (descent - ascent) / 2;
    return [a * x + c * y + e, b * x + d * y + f];
}

function isRotated(glyph) {
    const [, b, c] = glyph.matrix;
    return b !== 0 || c !== 0;
}

function isOutside([px, py], [x, y, width, height]) {
    return px < x || px > x + width || py < y || py > y + height;
}

/**
 * @returns {Object<string, number>|undefined} Glyphs outside their module's
 *   box, by module. Rotated glyphs (split cards) are not checked: their
 *   module boxes are not measured in the same coordinates.
 */
export function textOverflow(label) {
    const counts = {};
    for (const glyph of label.glyphs) {
        const source = label.sources[glyph.source];
        if (!source?.module || isRotated(glyph)) continue;
        const module = label.modules.find(candidate => {
            return candidate.module === source.module && candidate.render === source.render
                && (candidate.subcard ?? null) === (source.subcard ?? null);
        });
        if (!module || !isOutside(inkCenter(glyph), module.box)) continue;
        counts[source.module] = (counts[source.module] ?? 0) + 1;
    }
    return Object.keys(counts).length ? counts : undefined;
}
