// Splits the text a render label recorded into lines, for training and
// testing a line recognizer on exact crops.
//
// Glyphs on one baseline in one region form a line; inline symbols join the
// line whose text they sit on. Each line has its rectangle in canvas user
// space (before the paint transform) and that transform, so rotated text (split
// and aftermath halves) is cropped upright. The transcription is what was
// drawn: curly quotes, dashes and symbols such as {T}, with spaces read from
// the gaps between them.
import { symbolFromImage } from './symbols.js';
import { regionKey } from './visibleText.js';

// Text that is drawn twice: the hint bar (it repeats the other face) and the
// notched P/T of the other face. The footer is read, each part
// (visibleText.js FOOTER_PARTS) as lines of its own.
const SKIPPED = /^(?:[a-z]+\.)?(?:Flag|PT:renderNotchPT|FaceSymbol)/;
const FONT_SIZE = /([\d.]+)px/;
// Characters that are painted but leave no mark: zero-width spaces and
// joiners, and emoji variation selectors.
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff\ufe0e\ufe0f]/gu;

// Vertical extent of a line crop, in font sizes from the baseline.
export const LINE_TOP = 1.0;
export const LINE_BOTTOM = 0.35;

function fontSize(font) {
    return parseFloat(FONT_SIZE.exec(font)?.[1] ?? '0');
}

function fontFamily(font) {
    return font.replace(/^.*?px\s*/, '').split(',')[0].replace(/"/g, '').trim();
}

function sameMatrix(a, b) {
    return a.every((value, index) => Math.abs(value - b[index]) < 1e-6);
}

// A planeswalker's loyalty-cost badge ("+1 :") is a box of its own beside its
// ability. Its baseline can match a line of the ability's text or fall between
// two, so it is always a line of its own.
const LOYALTY_COST = 'div.walker-ability-cost';

function partOf(source) {
    return source.path.includes(LOYALTY_COST) ? 'loyaltyCost' : null;
}

function glyphItems(label) {
    return label.glyphs.flatMap(glyph => {
        const source = label.sources[glyph.source];
        if (!source?.module) return [];
        const region = regionKey(source);
        if (SKIPPED.test(region)) return [];
        const text = glyph.text.replace(INVISIBLE, '');
        if (!text) return [];
        return [{
            region, part: partOf(source), text, space: !text.trim(),
            x: glyph.x, right: glyph.x + glyph.advance, baseline: glyph.y,
            size: fontSize(glyph.font), font: fontFamily(glyph.font), matrix: glyph.matrix
        }];
    });
}

function symbolItems(label) {
    return label.images.flatMap(image => {
        const source = label.sources[image.source];
        if (!source?.module || !source.path.some(entry => entry.startsWith('abbr.sym'))) return [];
        const text = symbolFromImage(image);
        const region = regionKey(source);
        if (!text || SKIPPED.test(region) || image.args.length < 4) return [];
        const [x, y, width, height] = image.args.slice(-4);
        return [{ region, part: partOf(source), text, symbol: true, x, right: x + width, top: y, bottom: y + height, matrix: image.matrix }];
    });
}

// Saga chapter numbers are drawn as badge images (SagaText/assets/chapters/II.png),
// one per number, beside the chapter's text. Each badge is a line of its own
// in a 'chapter' region, read as its numeral, like a symbol-only line.
const CHAPTER_ICON = /\/chapters\/([IVX]+)\.(?:png|webp)$/;

function chapterItems(label) {
    return label.images.flatMap(image => {
        const source = label.sources[image.source];
        const numeral = image.src.match(CHAPTER_ICON)?.[1];
        if (!numeral || !source?.module || image.args.length < 4) return [];
        const region = regionKey(source).replace(/\/[^/]*$/, '') + '/chapter';
        const [x, y, width, height] = image.args.slice(-4);
        return [{ region, part: null, text: numeral, symbol: true, x, right: x + width, top: y, bottom: y + height, matrix: image.matrix }];
    });
}

// Groups the glyphs of a region by baseline, in the order they were painted.
function baselineLines(glyphs) {
    const lines = [];
    for (const glyph of glyphs) {
        const line = lines.find(candidate => candidate.region === glyph.region && candidate.part === glyph.part
            && Math.abs(candidate.baseline - glyph.baseline) < 0.5 && sameMatrix(candidate.matrix, glyph.matrix));
        if (line) line.items.push(glyph);
        else lines.push({ region: glyph.region, part: glyph.part, baseline: glyph.baseline, matrix: glyph.matrix, items: [glyph] });
    }
    return lines;
}

// A symbol belongs to the line in its region whose text band its middle falls in.
function attachSymbol(lines, symbol) {
    const middle = (symbol.top + symbol.bottom) / 2;
    let best = null;
    for (const line of lines) {
        if (line.region !== symbol.region || line.part !== symbol.part || !sameMatrix(line.matrix, symbol.matrix)) continue;
        const size = Math.max(...line.items.filter(item => !item.symbol).map(item => item.size));
        const top = line.baseline - LINE_TOP * size;
        const bottom = line.baseline + LINE_BOTTOM * size;
        if (middle < top || middle > bottom) continue;
        const distance = Math.abs(middle - (line.baseline - size * 0.35));
        if (!best || distance < best.distance) best = { line, distance };
    }
    if (best) best.line.items.push(symbol);
    return Boolean(best);
}

// Lines of symbols alone (a mana cost), grouped by their vertical band.
function symbolLines(symbols) {
    const lines = [];
    for (const symbol of symbols) {
        const line = lines.find(candidate => candidate.region === symbol.region && candidate.part === symbol.part
            && Math.abs(candidate.top - symbol.top) < (symbol.bottom - symbol.top) / 2
            && sameMatrix(candidate.matrix, symbol.matrix));
        if (line) line.items.push(symbol);
        else lines.push({ region: symbol.region, part: symbol.part, top: symbol.top, matrix: symbol.matrix, items: [symbol] });
    }
    return lines;
}

// A space is read from the gap between neighbors: 0–0.075 em without one,
// 0.225–0.3 em with one, for glyphs and symbols alike. Painted space glyphs
// cannot be used, because Card Magician paints some of them at the start of
// the line instead of where they are. Renderers that paint them in place
// (MSE, which also narrows the space after a comma to about 0.13 em) pass
// `paintedSpaces`: within a field, a space is wherever one was painted
// between two marks; between fields (a cost badge and its colon), it is
// still read from the gap.
const SPACE_GAP = 0.15;

function transcribe(items, size, paintedSpaces) {
    const sorted = [...items].sort((a, b) => a.x - b.x);
    const visible = sorted.filter(item => !item.space);
    let text = '';
    let previous = null;
    let painted = false;
    for (const item of sorted) {
        if (item.space) {
            painted = previous !== null;
            continue;
        }
        if (previous) {
            const gap = (item.x - previous.right) / size > SPACE_GAP;
            if (paintedSpaces && item.field === previous.field ? painted : gap) text += ' ';
        }
        text += item.text;
        previous = item;
        painted = false;
    }
    return { text, visible };
}

// Text on one baseline can belong to separate boxes. Rules text is not
// justified, so a gap of more than an em starts a new line.
const SEGMENT_GAP = 1.0;

function splitAtGaps(line) {
    const glyphs = line.items.filter(item => !item.symbol);
    const size = glyphs.length ? Math.max(...glyphs.map(item => item.size))
        : Math.max(...line.items.map(item => item.bottom - item.top));
    const items = [...line.items].sort((a, b) => a.x - b.x);
    const segments = [];
    for (const item of items) {
        const current = segments.at(-1);
        if (current && (item.x - current.right) / size <= SEGMENT_GAP) {
            current.items.push(item);
            current.right = Math.max(current.right, item.right);
        } else {
            segments.push({ ...line, items: [item], right: item.right });
        }
    }
    return segments;
}

function finish(line, paintedSpaces) {
    const glyphs = line.items.filter(item => !item.symbol && !item.space);
    const size = glyphs.length ? Math.max(...glyphs.map(item => item.size)) : null;
    const symbolHeight = Math.max(0, ...line.items.filter(item => item.symbol).map(item => item.bottom - item.top));
    const { text, visible } = transcribe(line.items, size ?? symbolHeight, paintedSpaces);
    if (!visible.length) return null;
    const left = Math.min(...visible.map(item => item.x));
    const right = Math.max(...visible.map(item => item.right));
    let top;
    let bottom;
    if (size) {
        top = line.baseline - LINE_TOP * size;
        bottom = line.baseline + LINE_BOTTOM * size;
    } else {
        top = Math.min(...visible.map(item => item.top));
        bottom = Math.max(...visible.map(item => item.bottom));
    }
    const fonts = [...new Set(glyphs.map(item => item.font))];
    return {
        region: line.region, ...(line.part && { part: line.part }), text,
        box: [left, top, right, bottom].map(value => Math.round(value * 1000) / 1000),
        matrix: line.matrix, fontSize: size, fonts,
        symbols: visible.filter(item => item.symbol).length
    };
}

/**
 * Groups drawn glyphs and symbols into text lines, in reading order. Glyphs
 * are {region, part, text, space, x, right, baseline, size, font, matrix};
 * symbols are {region, part, text, symbol: true, x, right, top, bottom,
 * matrix}. Positions are in the user space of their matrix. With
 * `paintedSpaces`, spaces come from the painted space glyphs, not from gaps.
 */
export function linesFromItems(glyphs, symbols, { paintedSpaces = false } = {}) {
    const lines = baselineLines(paintedSpaces ? glyphs : glyphs.filter(glyph => !glyph.space));
    const loose = symbols.filter(symbol => !attachSymbol(lines, symbol));
    const all = [...lines, ...symbolLines(loose)].flatMap(splitAtGaps).map(line => finish(line, paintedSpaces)).filter(Boolean);
    // Reading order: by region as painted, then top to bottom.
    all.sort((a, b) => a.region.localeCompare(b.region) || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    return all;
}

// How far, in image pixels, a line may reach past the image's edge.
const EDGE_TOLERANCE = 2;

// Whether a line lies within the exported image. A meld back face's half
// (meldStyle) draws the whole sideways card and shows only one half; text
// running past the edge (a long credit) is cut. Neither shows its labelled text.
function inImage(line, width, height) {
    const [a, b, c, d, e, f] = line.matrix;
    const [left, top, right, bottom] = line.box;
    const corners = [[left, top], [right, top], [left, bottom], [right, bottom]]
        .map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    return Math.min(...xs) >= -EDGE_TOLERANCE && Math.min(...ys) >= -EDGE_TOLERANCE
        && Math.max(...xs) <= width + EDGE_TOLERANCE && Math.max(...ys) <= height + EDGE_TOLERANCE;
}

/** @returns {object[]} the label's text lines within its image, in reading order. */
export function labelLines(label) {
    const lines = linesFromItems(glyphItems(label), [...symbolItems(label), ...chapterItems(label)]);
    const { width, height } = label.image ?? {};
    if (!width || !height) return lines;
    return lines.filter(line => inImage(line, width, height));
}
