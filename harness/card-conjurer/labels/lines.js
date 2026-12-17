// Splits the marks the canvas tracker recorded on Card Conjurer's card canvas
// (app/tracker.js) into text lines, grouped as Card Magician's are, with the
// same region names. Positions are in the card canvas's pixels.
import { LINE_BOTTOM, linesFromItems } from '../../card-magician/labels/lines.js';
import { hybrid } from '../../card-magician/labels/symbols.js';

// Card Conjurer's text boxes, by their key in card.text, and its collector
// information, by its key in card.bottomInfo (setBottomInfoStyle). The
// newer style's top line is "R 0123" (rarity, then number); the older
// style draws the rarity after the number, as a text of its own. The middle
// line is "SET • EN", the artist brush (U+FFEE) and the artist.
const REGIONS = {
    title: 'Name',
    mana: 'Cost',
    type: 'Type',
    rules: 'Text/rules',
    pt: 'PT',
    loyalty: 'Loyalty',
    topLeft: 'Footer:renderInfo/number',
    rarity: 'Footer:renderInfo/rarity',
    midLeft: 'Footer:renderInfo/setLanguage',
    note: 'Footer:renderLegal/footnote'
};
const BRUSH = '\uFFEE';
const ARTIST_REGION = 'Footer:renderInfo/illustrator';
const RARITY_REGION = 'Footer:renderInfo/rarity';

// Footer marks split into their parts: the artist after the brush, and a
// rarity letter leading the newer style's number line. Marks of one text
// come in drawing order.
function footerRegions(marks) {
    const regions = new Map();
    const afterBrush = new Set();
    let numberStarted = false;
    for (const mark of marks) {
        if (mark.kind !== 'text') continue;
        if (mark.source === 'midLeft') {
            if (mark.text.includes(BRUSH)) afterBrush.add('midLeft');
            else if (afterBrush.has('midLeft')) regions.set(mark, ARTIST_REGION);
        } else if (mark.source === 'topLeft' && mark.text.trim()) {
            if (!numberStarted && /^[A-Z]$/.test(mark.text.trim())) regions.set(mark, RARITY_REGION);
            numberStarted = true;
        }
    }
    return regions;
}

const FONT_SIZE = /([\d.]+)px/;
const SYMBOL_FILE = /\/img\/manaSymbols\/(?:[^/]+\/)*([^/.]+)\.(?:svg|png)$/;
const FLAVOR_BAR = 'bar';
const COLORS = /^[wubrg]{2}$/;
const NAMED = { t: 'T', untap: 'Q', inf: '∞', half: '½' };
// Card Conjurer draws a word's last f, h, m, n or k in Beleren as a
// private-use swash glyph; it reads as the plain letter.
const SWASHES = { '\ue006': 'f', '\ue007': 'h', '\ue008': 'm', '\ue009': 'n', '\ue00a': 'k' };
const SWASH = /[\ue006-\ue00a]/g;

/** The recognizer's token for one of Card Conjurer's symbol images, by file name. */
export function symbolToken(name) {
    if (/^\d+$/.test(name)) return `{${name}}`;
    if (NAMED[name]) return `{${NAMED[name]}}`;
    if (/^[wubrgcsxyze]$/.test(name)) return `{${name.toUpperCase()}}`;
    if (COLORS.test(name)) return hybrid(name);
    let match = name.match(/^2([wubrg])$/);
    if (match) return `{2/${match[1].toUpperCase()}}`;
    match = name.match(/^([wubrgc])p$/);
    if (match) return `{H/${match[1].toUpperCase()}}`;
    match = name.match(/^c([wubrg])$/);
    if (match) return `{C/${match[1].toUpperCase()}}`;
    return `{?${name}}`;
}

// Card Conjurer's transforms leave rounding noise where a rotation would be.
const upright = ([a, b, c, d]) => Math.abs(b) < 1e-6 * Math.abs(a) && Math.abs(c) < 1e-6 * Math.abs(d);

// The matrix's offset moves into the item's position, so items from separate
// draws share one space (the canvas's pixels).
function textItem(mark, region) {
    const [a, , , d, e, f] = mark.matrix;
    if (!upright(mark.matrix)) return null;
    const size = parseFloat(FONT_SIZE.exec(mark.font)?.[1] ?? '0') * d;
    return {
        region, part: null, text: mark.text.replace(SWASH, swash => SWASHES[swash]), space: false,
        x: e, right: e + a * mark.width, baseline: f, size,
        font: mark.font.replace(/^.*?px\s*/, ''), matrix: [1, 0, 0, 1, 0, 0]
    };
}

function imageBox(mark) {
    const [a, , , d, e, f] = mark.matrix;
    if (!upright(mark.matrix)) return null;
    return { x: e, right: e + a, top: f, bottom: f + d };
}

// A line is covered when a cover (the set symbol) hides more than this much of
// its width, in em, across its x-height band.
const COVERED_EM = 0.1;

function covered(line, covers) {
    const [left, top, right, bottom] = line.box;
    const size = line.fontSize ?? bottom - top;
    const baseline = line.fontSize ? bottom - LINE_BOTTOM * line.fontSize : bottom;
    return covers.some(([x0, y0, x1, y1]) => Math.min(right, x1) - Math.max(left, x0) > COVERED_EM * size
        && Math.min(baseline, y1) > Math.max(baseline - 0.7 * size, y0));
}

/**
 * @returns {object[]} the text lines of one rendered card, in reading order.
 * Lines partly hidden under the set symbol have `covered: true`.
 */
export function cardLines(marks) {
    // Some collector information is drawn twice in the same place.
    const seen = new Set();
    marks = marks.filter(mark => {
        if (mark.kind !== 'text' || !String(mark.source ?? '').match(/^(?:topLeft|midLeft|rarity|note)$/)) return true;
        const key = JSON.stringify([mark.source, mark.text, mark.matrix]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    // Flavor text is what follows the flavor bar in the rules box.
    const bar = marks.find(mark => mark.kind === 'image' && mark.source === 'rules'
        && mark.src.match(SYMBOL_FILE)?.[1] === FLAVOR_BAR);
    const barBox = bar && imageBox(bar);
    const flavorBelow = barBox ? (barBox.top + barBox.bottom) / 2 : Infinity;
    const glyphs = [];
    const symbols = [];
    const footer = footerRegions(marks);
    for (const mark of marks) {
        let region = footer.get(mark) ?? REGIONS[mark.source];
        if (!region) continue;
        if (mark.kind === 'text') {
            if (mark.text.includes(BRUSH)) continue;
            if (region === 'Text/rules' && mark.matrix[5] > flavorBelow) region = 'Text/flavor';
            const item = textItem(mark, region);
            if (item) glyphs.push(item);
            continue;
        }
        const name = mark.src.match(SYMBOL_FILE)?.[1];
        const box = imageBox(mark);
        if (!name || name === FLAVOR_BAR || !box) continue;
        symbols.push({ region, part: null, text: symbolToken(name), symbol: true, ...box, matrix: [1, 0, 0, 1, 0, 0] });
    }
    const covers = marks.filter(mark => mark.kind === 'cover').map(mark => mark.box);
    return linesFromItems(glyphs, symbols).map(line => covered(line, covers) ? { ...line, covered: true } : line);
}
