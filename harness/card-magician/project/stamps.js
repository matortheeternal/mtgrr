// Picks how a card's project stamps its cards, as Card Magician's project
// setting (stampBehavior) does: most projects keep the default, holostamping
// rares and mythics, and the rest stamp every card or none. A face's own
// stamp option (options.js, cardStamp) still overrides it. The label exporter
// applies the setting per card (card.mtgrr.project).
import { sha256 } from '../../lib/hash.js';

export const STAMP_BEHAVIORS = [
    ['raresHolo', 0.7],
    ['raresHoloOthersFlat', 0.12],
    ['allHolo', 0.06],
    ['allFlat', 0.06],
    ['none', 0.06]
];

/** Project settings for one card's stamps. */
export function stampProject(designId, seed) {
    let target = parseInt(sha256(`${seed}:stamps:${designId}`).slice(0, 8), 16) / 2 ** 32;
    for (const [stampBehavior, weight] of STAMP_BEHAVIORS) {
        target -= weight;
        if (target < 0) return { stampBehavior };
    }
    return { stampBehavior: STAMP_BEHAVIORS[0][0] };
}
