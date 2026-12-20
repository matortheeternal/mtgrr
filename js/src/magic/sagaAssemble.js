import { byPosition, groupDistance, join, minIndex, paragraphs } from './assembleText.js';

const STACKED_BADGES = { mse: 0.5 };
const STACKED_BADGES_DEFAULT = 0.09;
export const CHAPTERS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function rendererOf(template) {
    return (template || '').split('/')[0];
}

function badgeGroups(badges, template) {
    const stacked = STACKED_BADGES[rendererOf(template)] ?? STACKED_BADGES_DEFAULT;
    const groups = [];
    for (const badge of byPosition(badges)) {
        const last = groups.at(-1)?.at(-1);
        if (last && badge.baseline - badge.em - last.baseline < stacked * badge.em) {
            groups.at(-1).push(badge);
            continue;
        }
        groups.push([badge]);
    }
    return groups;
}

function numbered(chapters, rest) {
    const lines = chapters.map((group, index) =>
        `${CHAPTERS[Math.min(index, CHAPTERS.length - 1)]} — ${join(group)}`);
    return [...lines, ...rest].join('\n');
}

function chapterMarks(badges, chapters, template) {
    const marks = badgeGroups(badges, template).map(stack => {
        const middle = (stack[0].baseline - stack[0].em + stack.at(-1).baseline) / 2;
        const numerals = stack.map(badge => badge.text).join(', ');
        const distance = index => groupDistance(middle, chapters[index]);
        const anchor = minIndex(chapters.length, distance);
        return { middle, numerals, anchor };
    });
    for (const mark of marks) {
        if (mark.anchor === null) continue;
        const rivals = marks.filter(other => other.anchor === mark.anchor);
        const group = chapters[mark.anchor];
        const distance = index => groupDistance(rivals[index].middle, group);
        const nearest = rivals[minIndex(rivals.length, distance)];
        if (nearest !== mark) mark.anchor = null;
    }
    return marks;
}

function widestGap(chapters, from, to) {
    let best = null;
    let bestGap = -Infinity;
    for (let start = from; start <= to; start++) {
        const gap = chapters[start][0].baseline - chapters[start - 1].at(-1).baseline;
        if (best === null || gap > bestGap) {
            best = start;
            bestGap = gap;
        }
    }
    return best;
}

function chapterStarts(marks, chapters) {
    const anchored = marks.filter(mark => mark.anchor !== null)
        .sort((a, b) => a.anchor - b.anchor);
    const starts = new Map();
    anchored.forEach((mark, index) => {
        if (index === 0) {
            starts.set(mark.anchor, 0);
            return;
        }
        const after = anchored[index - 1].anchor + 1;
        starts.set(mark.anchor, widestGap(chapters, after, mark.anchor));
    });
    return starts;
}

export function sagaText(rules, badges, template = null) {
    const groups = paragraphs(rules);
    let cut = groups.findIndex(group => join(group).trim() === '---');
    if (cut < 0) cut = groups.length;
    const chapters = groups.slice(0, cut);
    const rest = groups.slice(cut).map(join);
    if (!badges.length) return numbered(chapters, rest);

    const marks = chapterMarks(badges, chapters, template);
    const starts = chapterStarts(marks, chapters);
    const sortedStarts = [...starts.values()].sort((a, b) => a - b);
    const spans = new Map(sortedStarts.map((start, index) =>
        [start, sortedStarts[index + 1] ?? chapters.length]));
    const lines = [];
    for (const mark of [...marks].sort((a, b) => a.middle - b.middle)) {
        if (mark.anchor === null) {
            lines.push(`${mark.numerals} — `);
            continue;
        }
        const start = starts.get(mark.anchor);
        const texts = chapters.slice(start, spans.get(start)).map(join);
        lines.push(`${mark.numerals} — ${texts[0]}`, ...texts.slice(1));
    }
    return [...lines, ...rest].join('\n');
}

export function sagaPreText(lines) {
    const badges = lines
        .filter(line => line.region === 'chapter' && CHAPTERS.includes(line.text))
        .map(line => line.text);
    let last;
    if (badges.length) {
        last = badges.reduce((best, badge) =>
            (CHAPTERS.indexOf(badge) > CHAPTERS.indexOf(best) ? badge : best));
    }
    if (!badges.length) {
        const count = paragraphs(lines.filter(line => line.region === 'rules')).length;
        last = CHAPTERS[Math.min(Math.max(count, 1), CHAPTERS.length) - 1];
    }
    return '(As this Saga enters and after your draw step, add a lore counter. '
        + `Sacrifice after ${last}.)`;
}
