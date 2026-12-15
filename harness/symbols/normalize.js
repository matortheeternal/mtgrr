// Prepares a set symbol SVG for Card Magician. Card Magician recolors a
// symbol's fills with the rarity gradient and its strokes with the rarity's
// outline color, so a symbol needs single-color geometry and an outline
// stroke. Scryfall's symbols and potrace output have no outline, so one is
// added the way Set Icon Editor draws it: a round-joined stroke.
//
// The stroke is 3/64 of the symbol's height (24 on Set Icon Editor's 512
// canvas). Card Magician draws every symbol at the same height (44px at
// export scale 2), where that is about 2px, which matches the outlines
// measured on printed M15 cards (1.6–2.9px at 745×1040).
//
// The input is trusted to be one of the known sources (Scryfall, potrace,
// Set Icon Editor), which keep their geometry in untransformed <path>s, or
// in transforms that do not scale (potrace with --unit 1).

export const OUTLINE_FRACTION = 3 / 64;
const OUTLINE = '#ffffff';
const SET_ICON_EDITOR = '<metadata id="set-icon-editor">';

function viewBox(svg) {
    const match = svg.match(/<svg\b[^>]*\bviewBox="([^"]+)"/);
    if (!match) throw new Error('Set symbol has no viewBox');
    const [x, y, width, height] = match[1].trim().split(/[\s,]+/).map(Number);
    if (!(width > 0 && height > 0)) throw new Error(`Bad viewBox: ${match[1]}`);
    return { x, y, width, height };
}

const round = value => Number(value.toFixed(3));

// Set Icon Editor already outlines its symbols, but older versions drew a
// thinner stroke, so the outline is brought to the current width.
function restrokeSetIconEditor(source, width) {
    return source.replace(/(<g id="Rendered geometry"[^>]*?\bstroke-width=")[^"]*"/, `$1${width}"`);
}

/** @returns {string} the SVG text Card Magician should load as symbol.svg. */
export function normalizeSymbol(source) {
    const box = viewBox(source);
    const width = round(box.height * OUTLINE_FRACTION);
    if (source.includes(SET_ICON_EDITOR)) return restrokeSetIconEditor(source, width);
    const body = source
        .replace(/<\?xml[^>]*\?>/g, '')
        .replace(/<!DOCTYPE[^>]*>/gi, '')
        .replace(/<metadata\b[\s\S]*?<\/metadata>/g, '')
        .replace(/\s*\bstroke="none"/g, '')
        .match(/<svg\b[^>]*>([\s\S]*)<\/svg>/)[1]
        .trim();
    // Scryfall's viewBoxes fit the geometry tightly; widen them so the outer
    // half of the outline is not clipped.
    const pad = width / 2;
    const viewBoxText = [box.x - pad, box.y - pad, box.width + width, box.height + width]
        .map(round).join(' ');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBoxText}">`
        + `<g fill="#000000" stroke="${OUTLINE}" stroke-width="${width}" stroke-linejoin="round">`
        + `${body}</g></svg>\n`;
}
