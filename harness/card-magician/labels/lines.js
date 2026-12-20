// Splits the text a Card Magician render label recorded into lines
// (lib/lines.js), keeping the lines within the exported image.
import { linesFromItems } from '../../lib/lines.js';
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

function fontSize(font) {
    return parseFloat(FONT_SIZE.exec(font)?.[1] ?? '0');
}

function fontFamily(font) {
    return font.replace(/^.*?px\s*/, '').split(',')[0].replace(/"/g, '').trim();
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
