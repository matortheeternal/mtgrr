// Turns converted designs (card-magician/designs/m15.js) into the Scryfall
// card objects Card Conjurer imports, so all renderers draw the same designs.
//
// Card Conjurer italicizes reminder text and ability words on import, as
// Card Magician does; other emphasis (Card Magician's _..._) becomes {i}..{/i}.
import { Rejection } from '../../card-magician/designs/m15.js';

// Lands without rules text are main cards too (m15.js gives them a layout
// of their own for Card Magician's textless land template).
export const LAYOUTS = ['main', 'land'];

const EMPHASIS = /_([^_]+)_/g;
// Phyrexian mana: Card Magician writes {H/G}, Scryfall {G/P}.
const PHYREXIAN = /\{H\/([WUBRGC])\}/g;
// Symbols Card Conjurer has no image for.
const UNSUPPORTED = /\{(?:HALF|[^{}]*\/[^{}]*\/[^{}]*)\}/;

function symbols(text) {
    const converted = text.replace(PHYREXIAN, '{$1/P}');
    if (UNSUPPORTED.test(converted)) throw new Rejection('cc-symbols');
    return converted;
}

/**
 * @param {{card: object, layout: string}} design - a converted design
 * @param {(symbols: string) => string} braces - a mana cost in {X} notation
 * @returns {object} the card as Scryfall describes it
 */
export function scryfallCard(design, braces) {
    if (!LAYOUTS.includes(design.layout)) throw new Rejection(`cc-layout-${design.layout}`);
    const face = design.card.front;
    // Card Conjurer reads its own markup in braces ({i}, {flavor}, ...) and
    // turns "//" into line breaks; a design using them would not draw as written.
    // A name starting "A-" gets the Alchemy symbol.
    for (const text of [face.name, face.rulesText, face.flavorText ?? ''])
        if (/\/\/|\{[^{}]*[a-z][^{}]*\}/.test(text)) throw new Rejection('cc-markup');
    if (face.name.startsWith('A-')) throw new Rejection('cc-markup');
    // Card Conjurer skips cards without a type line, or typed just "Card".
    const typeLine = face.subType ? `${face.superType ?? ''} — ${face.subType}`.trim() : face.superType ?? '';
    if (!typeLine || typeLine === 'Card') throw new Rejection('cc-type');
    return {
        name: face.name,
        mana_cost: face.manaCost?.symbols ? symbols(braces(face.manaCost.symbols)) : '',
        type_line: typeLine,
        oracle_text: symbols(face.rulesText).replace(EMPHASIS, '{i}$1{/i}'),
        ...(face.flavorText ? { flavor_text: face.flavorText } : {}),
        ...(face.showPT ? { power: face.power, toughness: face.toughness } : {}),
        rarity: face.rarity === 'special' ? 'special' : face.rarity,
        set: '',
        lang: 'en'
    };
}
