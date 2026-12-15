// Draws a deterministic, de-duplicated sample of converted designs.
//
// Every accepted design gets a score from hashing its content with the seed;
// the `count` lowest scores are kept (bottom-k sampling). The same seed and
// source data always give the same sample, and growing `count` only adds designs.
import { sha256 } from '../../lib/hash.js';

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

/**
 * @param {object} options
 * @param {(layout: string) => boolean} [options.acceptLayout] - Keeps only
 *   designs converted to an accepted layout.
 */
export async function sampleDesigns({ cards, converter, count, seed, acceptLayout = () => true }) {
    const stats = { scanned: 0, accepted: 0, duplicates: 0, filtered: 0, rejected: {} };
    const seen = new Set();
    const candidates = [];
    for await (const { origin, card } of cards) {
        stats.scanned++;
        const result = converter.convert(card, { seed: originSeed(origin) });
        if (result.rejected) {
            increment(stats.rejected, result.rejected);
            continue;
        }
        if (!acceptLayout(result.layout)) {
            stats.filtered++;
            continue;
        }
        const id = sha256(JSON.stringify(result.card));
        if (seen.has(id)) {
            stats.duplicates++;
            continue;
        }
        seen.add(id);
        stats.accepted++;
        const { card: converted, layout, artSlots } = result;
        candidates.push({ id, score: sha256(`${seed}:${id}`), origin, card: converted, layout, artSlots });
        if (candidates.length > count * 2) keepLowest(candidates, count);
    }
    keepLowest(candidates, count);
    const designs = candidates.map(({ score, ...design }) => ({
        ...design, baseName: baseNameOf(design.card, design.id)
    }));
    return { designs, stats };
}
