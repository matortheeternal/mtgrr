// Splits the text a render label recorded into lines, for training and
// testing a line recognizer on exact crops.
//
// Glyphs on one baseline in one region form a line; inline symbols join the
// line whose text they sit on. Each line has its rectangle in canvas user
// space (before the paint transform) and that transform, so rotated text (split
// and aftermath halves) is cropped upright. The transcription is what was
// drawn: curly quotes, dashes and symbols such as {T}, with spaces read from
// the gaps between them.
import { symbolFromAsset } from './symbols.js';
import { regionKey } from './visibleText.js';

// Text that is not a field, or is drawn twice: the collector line, the hint
// bar (it repeats the other face) and the notched P/T of the other face.
const SKIPPED = /^(?:[a-z]+\.)?(?:Footer|Flag|PT:renderNotchPT|FaceSymbol)/;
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
        const text = symbolFromAsset(image.src);
        const region = regionKey(source);
        if (!text || SKIPPED.test(region) || image.args.length < 4) return [];
        const [x, y, width, height] = image.args.slice(-4);
        return [{ region, part: partOf(source), text, symbol: true, x, right: x + width, top: y, bottom: y + height, matrix: image.matrix }];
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
// the line instead of where they are.
const SPACE_GAP = 0.15;

function transcribe(items, size) {
    const visible = items.filter(item => !item.space).sort((a, b) => a.x - b.x);
    let text = '';
    visible.forEach((item, index) => {
        const previous = visible[index - 1];
        if (previous && (item.x - previous.right) / size > SPACE_GAP) text += ' ';
        text += item.text;
    });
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

function finish(line) {
    const glyphs = line.items.filter(item => !item.symbol && !item.space);
    const size = glyphs.length ? Math.max(...glyphs.map(item => item.size)) : null;
    const symbolHeight = Math.max(0, ...line.items.filter(item => item.symbol).map(item => item.bottom - item.top));
    const { text, visible } = transcribe(line.items, size ?? symbolHeight);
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

/** @returns {object[]} the label's text lines, in reading order. */
export function labelLines(label) {
    const glyphs = glyphItems(label);
    const lines = baselineLines(glyphs.filter(glyph => !glyph.space));
    const loose = symbolItems(label).filter(symbol => !attachSymbol(lines, symbol));
    const all = [...lines, ...symbolLines(loose)].flatMap(splitAtGaps).map(finish).filter(Boolean);
    // Reading order: by region as painted, then top to bottom.
    all.sort((a, b) => a.region.localeCompare(b.region) || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    return all;
}
