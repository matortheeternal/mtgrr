export const TEXT_TURNS = { split: [3], room: [3], aftermath: [0, 1], battle: [3] };
export const SIDEWAYS = [1];
export const HALVES = new Set(['split', 'room']);
export const WINDOW_FACTS = new Set([
    'rarity', 'rarityConfidence', 'indicator', 'face', 'watermark'
]);
const FOOTER_TURN = 1;
const FOOTER_REGIONS = new Set(['rarity', 'number', 'illustrator']);
const CARD_TEXT_REGIONS = new Set(['name', 'type', 'rules', 'flavor']);

export function hasNameOrType(lines) {
    return lines.some(line => line.region === 'name' || line.region === 'type');
}

export function cardText(lines) {
    return lines.filter(line => CARD_TEXT_REGIONS.has(line.region)).length;
}

export function hasTextTurns(layout) {
    return Object.hasOwn(TEXT_TURNS, layout);
}

export function textViews(card, image, turn) {
    if (turn || !hasTextTurns(card.layout)) return { textTurns: [0], views: [0] };
    if (image.height <= image.width) return { textTurns: [0], views: [0, FOOTER_TURN] };
    const turns = TEXT_TURNS[card.layout];
    return { textTurns: turns, views: [...new Set([0, ...turns])].sort() };
}

export function footerLines(lines) {
    return lines.filter(line => FOOTER_REGIONS.has(line.region));
}
