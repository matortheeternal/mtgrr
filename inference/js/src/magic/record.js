import { framedTemplate, shownLayout } from './rules.js';
import { assemble, assembleParts, halves, rarity } from './assemble.js';
import { illustrator } from './credit.js';

const FIELDS = [
    'name', 'manaCost', 'typeLine', 'rulesText', 'preText', 'postText',
    'flavorText', 'power', 'toughness', 'loyalty', 'defense', 'colorIndicator',
    'rarity', 'watermark', 'illustrator'
];
const HALVED = new Set(['split', 'room']);

function assembleHalves(card, views) {
    const [bottom, top] = halves(views[card.textTurns.at(-1)]);
    return assembleParts({ top, bottom }, card.sourceTemplate);
}

function assembleAftermath(card, views) {
    const [top, bottom] = card.textTurns;
    return assembleParts({ top: views[top], bottom: views[bottom] }, card.sourceTemplate);
}

function assembleText(card, views) {
    if (HALVED.has(card.layout)) return assembleHalves(card, views);
    if (card.layout === 'aftermath' && card.textTurns.length === 2)
        return assembleAftermath(card, views);
    return assemble(views[card.textTurns[0]], card.sourceTemplate);
}

function heading(card) {
    const result = {
        renderer: card.renderer,
        layout: shownLayout(card),
        template: framedTemplate(card.template, card.frame),
        faceSymbol: card.faceSymbol,
        art: card.art
    };
    if (card.frameColor) result.frameColor = card.frameColor;
    if (card.meldStyle) result.meldStyle = card.meldStyle;
    return result;
}

export function assembleRecord(card, views) {
    if (card.error) return { error: card.error };
    const result = heading(card);
    const assembled = assembleText(card, views);
    const lines = card.views.flatMap(turn => views[turn]);
    const { typeLine } = assembled.fields;
    const { rarityConfidence, layout } = card;
    const found = rarity(lines, card.rarity, rarityConfidence, layout, typeLine);
    const credits = card.views.map(turn => illustrator(views[turn], result.template));
    const merged = {
        ...assembled.fields,
        colorIndicator: card.colorIndicator,
        rarity: found.rarity,
        watermark: card.watermark,
        illustrator: credits.find(Boolean)
    };
    const fields = FIELDS.map(field => [field, merged[field] ?? null]);
    result.fields = Object.fromEntries(fields);
    result.rarityFrom = found.from;
    if (found.uncertain) result.rarityUncertain = true;
    if (assembled.parts) result.parts = assembled.parts;
    return result;
}
