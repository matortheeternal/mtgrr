import { byPosition, join, minIndex, minOf, paragraphs } from './assembleText.js';

const LEVEL_LABEL_RIGHT = 225;
const LEVEL_PT_LEFT = 560;
const LEVEL_RANGE_EM = 3;
const LEVEL_BAND_EM = 7;
const LABEL_ABOVE_EM = 1.5;
const LEVEL_RANGE = /^\p{Nd}+\s*(?:-\s*\p{Nd}+|\+)$/u;
const LEVEL_UP = /(?<![\p{L}\p{N}_])level up(?![\p{L}\p{N}_])/iu;
const STATS = /^[\p{Nd}*X+-]+\/[\p{Nd}*X+-]+$/u;
const FIELD_REGIONS = new Set(['name', 'cost', 'type']);
const BAND_REGIONS = new Set(['rules', 'pt']);

function isMarker(line) {
    return line.region === 'rules' && line.right < LEVEL_LABEL_RIGHT
        && line.text.trim().toUpperCase() === 'LEVEL';
}

function rangesOf(lines, marker, end) {
    return byPosition(lines.filter(line =>
        line.region === 'rules' && line !== marker
        && line.right <= marker.right + marker.em
        && marker.baseline < line.baseline && line.baseline < end
        && line.baseline - marker.baseline < LEVEL_RANGE_EM * marker.em));
}

function labelsFromMarkers(lines, markers) {
    return markers.map((marker, index) => {
        const end = index + 1 < markers.length ? markers[index + 1].baseline : Infinity;
        return [marker, rangesOf(lines, marker, end)];
    });
}

function isLabelPiece(line) {
    return line.right < LEVEL_LABEL_RIGHT && !FIELD_REGIONS.has(line.region);
}

function labelsFromRanges(lines) {
    const found = byPosition(lines.filter(line =>
        isLabelPiece(line) && LEVEL_RANGE.test(line.text.trim())));
    return found.map(range => {
        const above = lines.filter(line =>
            line !== range && isLabelPiece(line)
            && range.baseline - line.baseline > 0
            && range.baseline - line.baseline < LABEL_ABOVE_EM * range.em);
        const top = minOf(above.map(line => line.baseline), range.baseline - range.em);
        return [{ baseline: top, em: range.em / 2, pieces: above }, [range]];
    });
}

function levelLabels(lines) {
    const markers = byPosition(lines.filter(isMarker));
    if (markers.length) return labelsFromMarkers(lines, markers);
    const levelUp = lines.some(line =>
        line.region === 'rules' && LEVEL_UP.test(line.text));
    if (!levelUp) return [];
    return labelsFromRanges(lines);
}

function takenLines(labels) {
    const taken = new Set();
    for (const [marker, ranges] of labels) {
        taken.add(marker);
        ranges.forEach(line => taken.add(line));
        (marker.pieces ?? []).forEach(piece => taken.add(piece));
    }
    return taken;
}

function halfBand(centers, labels) {
    const gaps = centers.slice(1).map((center, index) => center - centers[index])
        .sort((a, b) => a - b);
    if (gaps.length) return gaps[Math.floor(gaps.length / 2)] / 2;
    return LEVEL_BAND_EM * labels[0][0].em / 2;
}

export function levelBands(lines) {
    const labels = levelLabels(lines);
    if (!labels.length) return null;
    const centers = labels.map(([marker, ranges]) =>
        (marker.baseline + (ranges.at(-1) ?? marker).baseline) / 2);
    const half = halfBand(centers, labels);
    const taken = takenLines(labels);
    const above = [];
    const bands = labels.map(() => []);
    for (const line of lines) {
        if (taken.has(line) || !BAND_REGIONS.has(line.region)) continue;
        if (line.baseline < centers[0] - half) {
            above.push(line);
            continue;
        }
        bands[minIndex(centers.length, index => Math.abs(centers[index] - line.baseline))]
            .push(line);
    }
    return [labels.map((label, index) => [label, bands[index]]), above];
}

function bandStats(band) {
    const pt = band.filter(line => line.left > LEVEL_PT_LEFT);
    const stats = pt.filter(line => STATS.test(line.text.trim()));
    return byPosition(stats.length === 1 ? stats : pt).map(line => line.text.trim())
        .join('');
}

export function levelerText(bands, above) {
    const texts = paragraphs(above.filter(line => line.region === 'rules')).map(join);
    for (const [[, ranges], band] of bands) {
        texts.push(`LEVEL ${ranges.map(line => line.text.trim()).join('')}`);
        texts.push(bandStats(band));
        const text = band.filter(line => line.left <= LEVEL_PT_LEFT);
        texts.push(...paragraphs(text).map(join));
    }
    return texts.filter(Boolean).join('\n');
}
