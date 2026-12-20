
const WIDTH = 750;
const HEIGHT = 1046;
const ROTATED_LAYOUTS = new Set(['split', 'aftermath', 'room']);

const BOXES = {
    'magic/M15/Main': [['artImage', 56, 116, 636, 469]],
    'magic/M15/Adventure': [['artImage', 56, 116, 636, 470]],
    'magic/M15/Token': [['artImage', 54, 118, 642, 588]],
    'magic/M15/Walker': [['artImage', 48, 100, 654, 483]],
    'magic/M15/Saga': [['artImage', 373, 112, 319, 768]],
    'magic/M15/SagaCreature': [['artImage', 373, 218, 319, 574]],
    'magic/M15/Class': [['artImage', 58, 112, 319, 768]],
    'magic/M15/Split': [
        ['top.artImage', 100, 54, 299, 412],
        ['bottom.artImage', 100, 532, 299, 412]
    ],
    'magic/M15/Aftermath': [
        ['top.artImage', 58, 118, 634, 234],
        ['bottom.artImage', 412, 590, 214, 364]
    ],
    'magic/M15/Room': [['artImage', 100, 54, 428, 896]],
    'mse/m15-altered': [['artImage', 58, 118, 632, 462]],
    'mse/m15-mainframe-planeswalker': [['artImage', 50, 104, 648, 856]],
    'mse/m15-saga': [['artImage', 376, 118, 314, 758]]
};
BOXES['magic/M20/Emblem'] = BOXES['magic/M15/Token'];
BOXES['magic/M20/MechanicEmblem'] = BOXES['magic/M15/Token'];
BOXES['magic/Spotlight/Map'] = BOXES['magic/M15/Main'];

const CLEAR = {
    'magic/M15/Main': [['artImage', 30, 116, 690, 468]]
};

const CARD_CONJURER = {
    'magic/M15/Walker': [0.068, 0.101, 0.864, 0.8143],
    'magic/M15/Saga': [0.5, 0.1124, 0.4247, 0.7253],
    default: [0.0767, 0.1129, 0.8476, 0.4429]
};

const ABOVE_TYPE = {
    'magic/M15/Main': 43,
    'magic/M15/Adventure': 43,
    'magic/M15/Token': 38,
    'magic/M15/Walker': 41,
    'magic/M20/Emblem': 38,
    'magic/Spotlight/Map': 43
};

const ANCHOR_MIN = 0.6;
const ANCHOR_MAX = 1.4;

export function templateBoxes(card, clear = false) {
    if (card.renderer === 'card-conjurer' && !ROTATED_LAYOUTS.has(card.layout)) {
        const [x, y, w, h] = CARD_CONJURER[card.template] ?? CARD_CONJURER.default;
        return [['artImage', x * WIDTH, y * HEIGHT, w * WIDTH, h * HEIGHT]];
    }
    const source = card.sourceTemplate;
    return (clear && CLEAR[source]) || BOXES[source] || [];
}

export function artBoxes(card, lines, clear = false) {
    const boxes = templateBoxes(card, clear);
    const gap = card.renderer === 'card-magician'
        ? (ABOVE_TYPE[card.sourceTemplate] ?? null)
        : null;
    let minType = Infinity;
    for (const line of lines)
        if (line.region === 'type' && line.baseline < minType) minType = line.baseline;

    return boxes.map(([slot, left, top, width, baseHeight]) => {
        let height = baseHeight;
        if (gap !== null && minType < Infinity) {
            const anchored = minType - gap - top;
            const inRange = ANCHOR_MIN * baseHeight <= anchored
                && anchored <= ANCHOR_MAX * baseHeight;
            if (inRange) height = anchored;
        }
        return [slot, [left, top, width, height]];
    });
}

export function visibilityFor(maps, template, slotIndex, box) {
    const candidates = (maps?.[template] ?? []).filter(entry => entry.slot === slotIndex);
    if (!candidates.length) return null;
    let best = candidates[0];
    let bestDist = Infinity;
    for (const candidate of candidates) {
        let dist = 0;
        for (let i = 0; i < 4; i++) dist += Math.abs(candidate.box[i] - box[i]);
        if (dist < bestDist) {
            bestDist = dist;
            best = candidate;
        }
    }
    return best.map;
}
