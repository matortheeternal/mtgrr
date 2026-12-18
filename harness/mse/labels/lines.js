// Splits the glyphs and symbols an MSE render recorded (MSE_RENDER_LABELS;
// src/render/labels.cpp in the mtgrr-labels branch) into text lines, grouped
// as Card Magician's are, with the same region names.
import { LINE_BOTTOM, LINE_TOP, linesFromItems } from '../../card-magician/labels/lines.js';
import { hybrid } from '../../card-magician/labels/symbols.js';

// MSE font sizes are in points, and its internal units are pixels at 96 dpi.
export const EM_PER_POINT = 96 / 72;

// Card Magician's region names for the fields MSE draws. Other fields are
// not read. The collector line (card_code, "R 0116") holds the rarity
// character and the collector number, which are parts of their own.
// A second card's fields ("name 2", ...: an adventure, the other half of a
// split or aftermath card) are a part of their own, "part2.", as Card
// Magician's halves are. The vorthos box is Card Magician's footnote, an
// additional credit its designer credit. A battle's defense is its loyalty
// field.
const PART_FIELDS = {
    name: 'Name', casting_cost: 'Cost', type: 'Type', pt: 'PT', text: 'Text', rule_text: 'Text', flavor_text: 'Text'
};
const REGIONS = {
    illustrator: 'Footer:renderInfo/illustrator',
    card_code: 'Footer:renderInfo/number',
    set_code: 'Footer:renderInfo/setLanguage',
    auto_copyright: 'Footer:renderLegal/legal',
    secondary_copyright: 'Footer:renderLegal/legal',
    copyright_line: 'Footer:renderLegal/legal',
    vorthos_box: 'Footer:renderLegal/footnote',
    additional_credit: 'Footer:renderInfo/designer',
    ...Object.fromEntries(Object.entries(PART_FIELDS).map(([field, region]) => [`${field}_2`, `part2.${region}`])),
    rule_text_3: 'FuseText/rules',
    name: 'Name',
    casting_cost: 'Cost',
    type: 'Type',
    super_type: 'Type',
    sub_type: 'Type',
    pt: 'PT',
    loyalty: 'Loyalty',
    text: 'Text',
    rule_text: 'Text',
    chapter_text: 'Text/pre',
    ...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`level_${index + 1}_text`, 'Text/rules'])),
    ...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`loyalty_cost_${index + 1}`, 'Text/rules'])),
    ...Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`colon_${index + 1}`, 'Text/rules']))
};

// A planeswalker ability's cost badge is a line of its own, as in Card
// Magician, and MSE draws the colon after it in a field of its own.
const COST = /^(?:loyalty_cost|colon)_(\d+)$/;

function partOf(field) {
    return COST.test(field) ? 'loyaltyCost' : null;
}

// Each field has its own matrix, offset to where the field is. Positions are
// moved into the face's coordinates, so lines can join across fields.
function toFace(item) {
    const [a, b, c, d, e, f] = item.matrix;
    if (b || c) return item;
    const moved = { ...item, matrix: [a, 0, 0, d, 0, 0], x: item.x + e / a, right: item.right + e / a };
    if ('baseline' in item) moved.baseline = item.baseline + f / d;
    if ('top' in item) Object.assign(moved, { top: item.top + f / d, bottom: item.bottom + f / d });
    return moved;
}

// The colon sits beside the badge, centered on it rather than on its baseline.
function onCostBaselines(glyphs) {
    const baselines = {};
    for (const glyph of glyphs) {
        const [, field, number] = glyph.field.match(/^(loyalty_cost)_(\d+)$/) ?? [];
        if (field) baselines[number] ??= glyph.baseline;
    }
    return glyphs.map(glyph => {
        const number = glyph.field.match(/^colon_(\d+)$/)?.[1];
        return number && baselines[number] !== undefined ? { ...glyph, baseline: baselines[number] } : glyph;
    });
}

// Characters that are painted but leave no mark.
const INVISIBLE = /[​-‍⁠﻿︎️­]/gu;
const FLAVOR = /<i-flavor>([\s\S]*?)<\/i-flavor>/g;
const COLORS = /^[WUBRG](?:\/[WUBRG])+$/;

/** Index ranges of a field's tagged text that are flavor text. */
function flavorSpans(tagged) {
    return [...(tagged ?? '').matchAll(FLAVOR)].map(match => {
        const start = match.index + '<i-flavor>'.length;
        return [start, start + match[1].length];
    });
}

function regionOf(field, index, spans) {
    const region = REGIONS[field];
    if (region !== 'Text' && region !== 'part2.Text') return region;
    return spans.some(([start, end]) => index >= start && index < end) ? `${region}/flavor` : `${region}/rules`;
}

/** The recognizer's token for an MSE symbol code: {T}, {2/W}, {G/U}. */
export function symbolToken(code) {
    const upper = code.toUpperCase();
    if (COLORS.test(upper)) return hybrid(upper.replace(/\//g, '').toLowerCase());
    return `{${upper}}`;
}

// The rarity character leads the collector line: its first glyph, when that
// is a capital letter followed by a space.
const RARITY_REGION = 'Footer:renderInfo/rarity';

function rarityGlyph(glyphs) {
    const code = glyphs.filter(glyph => glyph.field === 'card_code').sort((a, b) => a.index - b.index);
    const first = code.findIndex(glyph => glyph.text.trim());
    if (first < 0 || !/^[A-Z]$/.test(code[first].text) || (code[first + 1] && code[first + 1].text.trim())) return null;
    return code[first];
}

// Symbol fonts that draw plain text letters as images (magic-new-token's
// embossed gold uppercase name banner) rather than Magic symbols.
const TEXT_SYMBOL_FONTS = new Set(['magic-embossedletters']);

function isTextSymbol(symbol) {
    if (symbol.font) return TEXT_SYMBOL_FONTS.has(symbol.font);
    // Older label files did not record symbol.font; only new-token draws symbols in name.
    return symbol.field === 'name';
}

function faceItems(face) {
    const spans = Object.fromEntries(Object.entries(face.fields ?? {}).map(([field, tagged]) => [field, flavorSpans(tagged)]));
    const rarity = rarityGlyph(face.glyphs);
    const textSymbolBaselines = {};
    const textSymbolGlyphs = [];
    const symbols = [];
    for (const symbol of face.symbols) {
        const region = regionOf(symbol.field, -1, []);
        if (!region) continue;
        const [x, y, width, height] = symbol.box;
        if (isTextSymbol(symbol)) {
            const size = height / (LINE_TOP + LINE_BOTTOM);
            const baseline = y + LINE_TOP * size;
            const item = toFace({
                field: symbol.field, region, part: partOf(symbol.field),
                text: symbol.code.toUpperCase(), space: !symbol.code.trim(),
                x, right: x + width, baseline, size,
                font: symbol.font ?? 'magic-embossedletters', matrix: symbol.matrix
            });
            textSymbolBaselines[symbol.field] ??= item.baseline;
            textSymbolGlyphs.push(item);
            continue;
        }
        if (!symbol.code.trim()) continue;
        symbols.push(toFace({
            region: region === 'Text' || region === 'part2.Text' ? `${region}/rules` : region, part: partOf(symbol.field),
            text: symbolToken(symbol.code), symbol: true,
            x, right: x + width, top: y, bottom: y + height, matrix: symbol.matrix
        }));
    }
    const glyphs = onCostBaselines([
        ...face.glyphs.flatMap(glyph => {
            const region = glyph === rarity ? RARITY_REGION : regionOf(glyph.field, glyph.index, spans[glyph.field] ?? []);
            if (!region) return [];
            // Characters an always-symbol field (magic-new-token's name) cannot draw
            // fall back to MSE's unconfigured 1pt black default font on a black box
            // and are invisible. Keep only a space marker when the field also has
            // visible text symbols so gaps between letters remain separated.
            if (glyph.field in textSymbolBaselines) {
                return [toFace({
                    field: glyph.field, region, part: partOf(glyph.field), text: ' ', space: true,
                    x: glyph.x, right: glyph.x + glyph.advance, baseline: glyph.y,
                    size: glyph.size * EM_PER_POINT, font: glyph.font, matrix: glyph.matrix
                })].map(item => ({ ...item, baseline: textSymbolBaselines[glyph.field] }));
            }
            if (glyph.field === 'name' && glyph.size <= 1) return [];
            const text = glyph.text.replace(INVISIBLE, '');
            if (!text) return [];
            return [toFace({
                field: glyph.field, region, part: partOf(glyph.field), text, space: !text.trim(),
                x: glyph.x, right: glyph.x + glyph.advance, baseline: glyph.y,
                size: glyph.size * EM_PER_POINT, font: glyph.font, matrix: glyph.matrix
            })];
        }),
        ...textSymbolGlyphs
    ]);
    return { glyphs, symbols };
}

// A saga's chapter numbers are badge images: choice fields "chapter 1" to
// "chapter 10", and "chapter custom" for the last. The stylesheet moves the
// badges it does not use below the card. Each badge on the card is a line
// of its own in a 'chapter' region, read as its numeral, numbered from the top.
const CHAPTER_BADGE = /^chapter_(?:\d+|custom)$/;
const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function chapterItems(face) {
    const badges = (face.images ?? []).flatMap(image => {
        if (!CHAPTER_BADGE.test(image.field)) return [];
        const [x, y, width, height] = image.box;
        const [, , , d, , f] = image.matrix;
        if (face.height !== undefined && f + d * y >= face.height) return [];
        return [toFace({ region: 'Text/chapter', part: null, symbol: true,
            x, right: x + width, top: y, bottom: y + height, matrix: image.matrix })];
    });
    return badges.sort((a, b) => a.top - b.top).map((badge, index) => ({ ...badge, text: NUMERALS[index] ?? '?' }));
}

/** Fields drawn on the face that are not read, with how many glyphs each has. */
export function unreadFields(face) {
    const counts = {};
    for (const item of [...face.glyphs, ...face.symbols])
        if (!REGIONS[item.field]) counts[item.field] = (counts[item.field] ?? 0) + 1;
    return counts;
}

/** @returns {object[]} the text lines of one face of an MSE label file, in reading order. */
export function faceLines(face) {
    const { glyphs, symbols } = faceItems(face);
    return linesFromItems(glyphs, [...symbols, ...chapterItems(face)], { paintedSpaces: true });
}
