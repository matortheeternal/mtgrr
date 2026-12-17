// Rebuilds the text a viewer sees in each card module from a render label:
// painted glyphs and inline symbols, in document order, with a line break
// between block elements (paragraphs, quotes, citations).
import { symbolFromAsset } from './symbols.js';

const BLOCK_TAGS = new Set(['p', 'q', 'cite', 'li']);

function compareOrder(a, b) {
    const length = Math.min(a.length, b.length);
    for (let index = 0; index < length; index++) {
        if (a[index] !== b[index]) return a[index] - b[index];
    }
    return a.length - b.length;
}

function tagOf(pathEntry) {
    return pathEntry.split('.')[0];
}

// The DOM order path ends with the path entries (plus the text node itself),
// so the block element's position in `order` can be found from the end.
function blockKey(source) {
    const blockIndex = source.path.findIndex(entry => BLOCK_TAGS.has(tagOf(entry)));
    if (blockIndex < 0) return '';
    const trailing = source.path.length - blockIndex + (source.kind === 'text' ? 1 : 0);
    return source.order.slice(0, source.order.length - trailing + 1).join('.');
}

// "Text", "Footer:renderInfo", or "adventure.Text" for a subcard's module.
function moduleKey(source) {
    const key = source.render ? `${source.module}:${source.render}` : source.module;
    return source.subcard ? `${source.subcard}.${key}` : key;
}

function glyphItems(label) {
    return label.glyphs
        .filter(glyph => glyph.source !== null)
        .map(glyph => ({
            source: label.sources[glyph.source], sub: glyph.grapheme, text: glyph.text
        }));
}

function symbolItems(label) {
    return label.images
        .filter(image => image.source !== null)
        .map(image => ({ source: label.sources[image.source], sub: 0, text: symbolFromAsset(image.src) }))
        .filter(item => item.text && item.source.path.some(entry => entry.startsWith('abbr.sym')));
}

// Saga chapter numbers are drawn as icons (SagaText/assets/chapters/II.png).
const CHAPTER_ICON = /\/chapters\/([IVX]+)\.(?:png|webp)$/;

function chapterItems(label) {
    return label.images
        .filter(image => image.source !== null && CHAPTER_ICON.test(image.src))
        .map(image => ({ source: label.sources[image.source], sub: 0, text: `${image.src.match(CHAPTER_ICON)[1]} ` }));
}

// Whitespace-only text nodes are not painted, so labels list them separately.
// Spaces outside any block element are template formatting between blocks.
function spaceItems(label) {
    return (label.whitespace ?? [])
        .map(space => ({ source: { ...space, kind: 'text' }, sub: 0, text: ' ', space: true }));
}

function collapseWhitespace(text) {
    return text.replace(/ {2,}/g, ' ').replace(/ *\n */g, '\n').trim();
}

// Regions of a module that hold different fields: rules and flavor text share
// the Text module, a saga's reminder and post text are drawn by SagaText, and
// the hint bar has a left and a right side.
const REGIONS = {
    'rules-text': 'rules',
    'flavor-text': 'flavor',
    'pre-text': 'pre',
    'post-text': 'post',
    'flag-left': 'left',
    'flag-right': 'right'
};

// The footer's parts. M15's footer draws two rows of plain divs (rarity
// character and collector number; set code • language and the credits), or
// two columns when the rarity goes after the number (number and set code •
// language; rarity and the credits), then the footnote and legal line.
// Classic's draws only the illustrator credit, and its legal line ends with
// the collector number.
export const FOOTER_PARTS = ['rarity', 'number', 'setLanguage', 'illustrator', 'designer', 'footnote', 'legal'];
const FOOTER_GRID = {
    row: [['rarity', 'number'], ['setLanguage', null]],
    column: [['number', 'setLanguage'], ['rarity', null]]
};

function footerRegion(source) {
    const classes = source.path.flatMap(entry => entry.split('.').slice(1));
    if (source.render === 'renderLegal') return classes.includes('footnote') ? 'footnote' : 'legal';
    if (classes.includes('credit-designer')) return 'designer';
    if (classes.includes('credit-illustrator')) return 'illustrator';
    const grid = FOOTER_GRID[classes[0]];
    if (!grid || source.path.length !== 2) return 'illustrator';
    // DOM child indices of the container and the div in it (whitespace text
    // nodes come between, so the first child is at 0 or 1).
    const trailing = source.path.length + (source.kind === 'text' ? 1 : 0);
    const [outer, inner] = source.order.slice(source.order.length - trailing);
    return grid[outer > 1 ? 1 : 0][inner > 1 ? 1 : 0] ?? 'illustrator';
}

function regionOf(source) {
    if (source.module === 'Footer') return footerRegion(source);
    for (const entry of source.path) {
        for (const className of entry.split('.').slice(1))
            if (Object.hasOwn(REGIONS, className)) return REGIONS[className];
    }
    return null;
}

// "Text/rules", "adventure.Text/flavor", or "Name" for a module without regions.
export function regionKey(source) {
    const region = regionOf(source);
    return region ? `${moduleKey(source)}/${region}` : moduleKey(source);
}

export function moduleTexts(label) {
    return collectTexts(label, moduleKey);
}

export function regionTexts(label) {
    return collectTexts(label, regionKey);
}

function collectTexts(label, keyOf) {
    const items = [...glyphItems(label), ...symbolItems(label), ...chapterItems(label), ...spaceItems(label)]
        .filter(item => item.source.module)
        .filter(item => !item.space || blockKey(item.source))
        .sort((a, b) => compareOrder(a.source.order, b.source.order) || a.sub - b.sub);
    const texts = new Map();
    const lastBlock = new Map();
    for (const item of items) {
        const key = keyOf(item.source);
        const block = blockKey(item.source);
        const separator = texts.has(key) && lastBlock.get(key) !== block ? '\n' : '';
        texts.set(key, (texts.get(key) ?? '') + separator + item.text);
        lastBlock.set(key, block);
    }
    return Object.fromEntries([...texts].map(([key, text]) => [key, collapseWhitespace(text)]));
}
