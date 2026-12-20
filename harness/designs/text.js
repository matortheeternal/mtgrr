// Converts EggHub (MSE export) text markup into Card Magician rules text syntax.
//
// EggHub marks italics and bold with [i]...[/i] and [b]...[/b]. Card Magician
// italicizes parentheses on its own, uses _..._ for other emphasis, and treats
// * and _ in plain text as markup, so designs containing them are rejected.

const ITALIC_SPAN = /\[i\]([\s\S]*?)\[\/i\]/g;
const BOLD_SPAN = /\[b\]([\s\S]*?)\[\/b\]/g;
const BBCODE_TAG = /\[\/?[ib]\]/g;
const MARKUP_CHARACTERS = /[*_]/;
const REMINDER = /^\(.*\)$/s;
const ABILITY_WORD_DASH = /^\s*—/;

// Card Magician italicizes reminder text and ability words ("Word — ...") by
// itself; any other italic span becomes explicit _emphasis_.
function convertItalicSpan(match, content, offset, text) {
    if (!content.trim()) return content;
    if (REMINDER.test(content.trim())) return content;
    if (ABILITY_WORD_DASH.test(text.slice(offset + match.length))) return content;
    return `_${content}_`;
}

export function hasMarkupCharacters(text) {
    return MARKUP_CHARACTERS.test(text.replace(BBCODE_TAG, ''));
}

// Bold spans become *strong* markup, one span per line (Card Magician's
// toggles are safest kept within a paragraph), with spaces at their edges
// outside. Nested and stray [b] tags, common in EggHub text, are dropped.
function convertBoldSpan(match, content) {
    return content.replace(/\[\/?b\]/g, '').split('\n').map(line => {
        const [, before, word, after] = line.match(/^(\s*)([\s\S]*?)(\s*)$/);
        return word ? `${before}*${word}*${after}` : line;
    }).join('\n');
}

/**
 * @param {string} text - EggHub rules text.
 * @param {{bold?: boolean}} [options] - `bold` keeps [b] spans as *strong*
 *   text. Without it they are dropped, as for every face before archetype
 *   and reminder cards.
 */
export function convertRulesText(text, { bold = false } = {}) {
    let converted = text.replace(/\r\n?/g, '\n');
    if (bold) {
        converted = converted.replace(/(\[b\])+/g, '[b]').replace(/(\[\/b\])+/g, '[/b]')
            .replace(BOLD_SPAN, convertBoldSpan).replace(/ {2,}/g, ' ');
    }
    return converted
        .replace(ITALIC_SPAN, convertItalicSpan)
        .replace(BBCODE_TAG, '')
        .trim();
}

export function convertFlavorText(text) {
    const plain = text.replace(/\r\n?/g, '\n').replace(BBCODE_TAG, '').trim();
    return plain || null;
}

export function splitTypeLine(type) {
    const [superType, ...rest] = type.split(/\s+[—–-]\s+/);
    return { superType: superType.trim(), subType: rest.join(' ').trim() };
}

export function splitPowerToughness(pt) {
    if (!pt) return { power: '', toughness: '' };
    const [power, toughness = ''] = pt.split('/');
    return { power: power.trim(), toughness: toughness.trim() };
}
