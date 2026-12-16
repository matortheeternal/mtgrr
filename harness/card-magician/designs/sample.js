// Draws a deterministic, de-duplicated sample of converted designs.
//
// Every accepted design gets a score from hashing its content with the seed;
// the `count` lowest scores are kept (bottom-k sampling). The same seed and
// source data always give the same sample, and growing `count` only adds designs.
import { sha256 } from '../../lib/hash.js';
import { SPLITS as SPLIT_ORDER } from '../../splits/split.js';

const FILENAME_UNSAFE = /[\\/:*?"<>|\u0000-\u001f]/g;

function originSeed(origin) {
    return parseInt(sha256(`${origin.file}#${origin.index}`).slice(0, 8), 16);
}

// Split and aftermath cards are named after their halves.
function nameOf(front) {
    return front.name ?? [front.top?.name, front.bottom?.name].filter(Boolean).join(' + ');
}

function baseNameOf(card, id) {
    const name = nameOf(card.front).replace(FILENAME_UNSAFE, '').trim().slice(0, 80);
    return `${name} ${id.slice(0, 8)}`;
}

function increment(counts, key) {
    counts[key] = (counts[key] ?? 0) + 1;
}

function keepLowest(candidates, count) {
    candidates.sort((a, b) => a.score.localeCompare(b.score));
    candidates.length = Math.min(candidates.length, count);
}

// Shares `count` between layouts as evenly as their candidates allow: a
// layout with too few candidates gives its remaining share to the others.
export function balancedQuotas(available, count) {
    const quotas = {};
    const layouts = Object.keys(available).sort((a, b) => available[a] - available[b] || a.localeCompare(b));
    let remaining = count;
    layouts.forEach((layout, index) => {
        const share = Math.floor(remaining / (layouts.length - index));
        quotas[layout] = Math.min(available[layout], share);
        remaining -= quotas[layout];
    });
    // Rounding leaves at most one per layout; hand it to layouts with spare candidates.
    for (const layout of layouts.toReversed()) {
        if (!remaining) break;
        if (quotas[layout] < available[layout]) { quotas[layout]++; remaining--; }
    }
    return quotas;
}

/**
 * @param {object} options
 * @param {(layout: string) => boolean} [options.acceptLayout] - Keeps only
 *   designs converted to an accepted layout.
 * @param {string} [options.split] - Keeps only designs from this split.
 * @param {(origin: object) => string|null} [options.splitOf] - The split of a
 *   card's origin; required with `split`.
 * @param {(design: object) => string[]} [options.leakKeys] - Keys (card
 *   names) a design must not share with a design in an earlier split
 *   (train, then val, then test).
 * @param {boolean} [options.balanceLayouts] - Samples layouts evenly instead
 *   of in proportion to the source.
 * @param {(card: object) => boolean} [options.acceptCard] - Keeps only
 *   designs whose converted card passes (e.g. ones with rare characters).
 */
export async function sampleDesigns({
    cards, converter, count, seed, acceptLayout = () => true,
    split = null, splitOf = () => null, leakKeys = null, balanceLayouts = false, acceptCard = () => true
}) {
    const stats = {
        scanned: 0, accepted: 0, duplicates: 0, filtered: 0, otherSplit: 0, leaked: 0, rejected: {}
    };
    const seen = new Set();
    const groups = new Map();
    // Keys of designs in each split before the sampled one.
    const earlier = SPLIT_ORDER.slice(0, Math.max(0, SPLIT_ORDER.indexOf(split)));
    const earlierKeys = new Set();
    const buffer = count * 2;
    for await (const { origin, card } of cards) {
        stats.scanned++;
        const result = converter.convert(card, { seed: originSeed(origin) });
        if (result.rejected) {
            increment(stats.rejected, result.rejected);
            continue;
        }
        if (!acceptLayout(result.layout) || !acceptCard(result.card)) {
            stats.filtered++;
            continue;
        }
        const { card: converted, layout, artSlots } = result;
        // Checked before de-duplication, so a card repeated in an earlier
        // split still keeps its copies out of this one.
        const designSplit = split ? splitOf(origin) : null;
        if (split && designSplit !== split) {
            if (leakKeys && earlier.includes(designSplit))
                for (const key of leakKeys({ card: converted, layout })) earlierKeys.add(key);
            stats.otherSplit++;
            continue;
        }
        const id = sha256(JSON.stringify(converted));
        if (seen.has(id)) {
            stats.duplicates++;
            continue;
        }
        seen.add(id);
        stats.accepted++;
        const group = balanceLayouts ? layout : '';
        if (!groups.has(group)) groups.set(group, []);
        const candidates = groups.get(group);
        candidates.push({ id, score: sha256(`${seed}:${id}`), origin, card: converted, layout, artSlots });
        // The buffer leaves room for candidates dropped as leaks at the end.
        if (candidates.length > buffer * 2) keepLowest(candidates, buffer);
    }
    const available = {};
    for (const [group, candidates] of groups) {
        keepLowest(candidates, buffer);
        const kept = candidates.filter(candidate => {
            return !leakKeys || !leakKeys(candidate).some(key => earlierKeys.has(key));
        });
        stats.leaked += candidates.length - kept.length;
        groups.set(group, kept);
        available[group] = kept.length;
    }
    const quotas = balanceLayouts ? balancedQuotas(available, count) : { '': count };
    const designs = [...groups].flatMap(([group, candidates]) => {
        keepLowest(candidates, quotas[group]);
        return candidates;
    });
    designs.sort((a, b) => a.score.localeCompare(b.score));
    if (designs.length < count) stats.shortfall = count - designs.length;
    return {
        designs: designs.map(({ score, ...design }) => ({
            ...design, ...(split ? { split } : {}), baseName: baseNameOf(design.card, design.id)
        })),
        stats
    };
}
