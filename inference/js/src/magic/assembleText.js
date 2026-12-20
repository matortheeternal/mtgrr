export const BREAK_EM = 1.15;
export const SAME_ROW_EM = 0.5;
const GAP_EM = 0.15;
const FLAVOR_ROOM = 1.5;

const DASH_AT_END = /\S[-—]$/u;
const MINUS_AT_END = /\s-$/u;
const NUMBER_START = /^[\p{Nd}X]/u;
const DASH_INTO_WORD = /^—\S/u;
const WHITESPACE = /\s+/gu;
const LEADING_HYPHEN = /^[-–]/u;

export function pyLength(text) {
    return [...text].length;
}

export function minIndex(count, score) {
    let best = null;
    let bestScore = Infinity;
    for (let index = 0; index < count; index++) {
        const value = score(index);
        if (best === null || value < bestScore) {
            best = index;
            bestScore = value;
        }
    }
    return best;
}

export function byPosition(lines) {
    return [...lines].sort((a, b) => (a.baseline - b.baseline) || (a.left - b.left));
}

export function maxOf(values, fallback) {
    return values.length ? Math.max(...values) : fallback;
}

export function minOf(values, fallback) {
    return values.length ? Math.min(...values) : fallback;
}

export function rowText(row) {
    let text = '';
    let last = null;
    for (const line of [...row].sort((a, b) => a.left - b.left)) {
        if (!line.text) continue;
        const gap = last ? line.left - last.right : 0;
        if (last && gap > GAP_EM * Math.min(line.em, last.em)) text += ' ';
        text += line.text;
        last = line;
    }
    return text;
}

function sameRow(line, other) {
    const em = Math.min(line.em, other.em);
    return Math.abs(line.baseline - other.baseline) < SAME_ROW_EM * em;
}

export function rows(lines) {
    const result = [];
    for (const line of byPosition(lines)) {
        const last = result.at(-1);
        if (last && sameRow(line, last[0])) {
            last.push(line);
            continue;
        }
        result.push([line]);
    }
    return result.map(row => ({
        baseline: row[0].baseline,
        em: Math.max(...row.map(line => line.em)),
        left: Math.min(...row.map(line => line.left)),
        right: Math.max(...row.map(line => line.right)),
        text: rowText(row)
    }));
}

export function paragraphs(lines) {
    const groups = [];
    for (const row of rows(lines)) {
        const last = groups.at(-1)?.at(-1);
        if (last && row.baseline - last.baseline < BREAK_EM * Math.min(row.em, last.em)) {
            groups.at(-1).push(row);
            continue;
        }
        groups.push([row]);
    }
    return groups;
}

export function glue(before, after) {
    if (before.endsWith('(') || DASH_AT_END.test(before)) return '';
    if (MINUS_AT_END.test(before) && NUMBER_START.test(after)) return '';
    if (DASH_INTO_WORD.test(after)) return '';
    return ' ';
}

export function join(paragraph) {
    let text = '';
    for (const row of paragraph) {
        if (!row.text) continue;
        text = text ? text + glue(text, row.text) + row.text : row.text;
    }
    return text;
}

export function joinAll(groups) {
    return groups.map(join).join('\n');
}

export function endedShort(row, after, right) {
    const width = (row.right - row.left) / Math.max(pyLength(row.text), 1);
    const word = pyLength(after.text.split(' ')[0]) + 1;
    return right - row.right > FLAVOR_ROOM * word * width;
}

function loyaltyCost(lines) {
    const sorted = [...lines].sort((a, b) => a.left - b.left);
    const text = sorted.map(line => line.text).join('').replace(WHITESPACE, '')
        .replace(LEADING_HYPHEN, '−');
    return text.endsWith(':') ? text : `${text}:`;
}

function shortLineParagraphs(groups, right) {
    return groups.flatMap(group => splitShort(group, right));
}

function splitShort(group, right) {
    const result = [[group[0]]];
    for (const row of group.slice(1)) {
        if (endedShort(result.at(-1).at(-1), row, right)) {
            result.push([row]);
            continue;
        }
        result.at(-1).push(row);
    }
    return result;
}

export function groupDistance(middle, group) {
    const top = group[0].baseline - group[0].em;
    const bottom = group.at(-1).baseline;
    if (top <= middle && middle <= bottom) return 0;
    return Math.min(Math.abs(middle - top), Math.abs(middle - bottom));
}

export function walkerText(rules, costs) {
    let groups = paragraphs(rules);
    const badges = rows(costs);
    if (groups.length < badges.length)
        groups = shortLineParagraphs(groups, Math.max(...rules.map(line => line.right)));
    const prefixes = groups.map(() => '');
    for (const badge of badges) {
        if (!groups.length) continue;
        const middle = badge.baseline - badge.em / 2;
        const distance = index => groupDistance(middle, groups[index]);
        const best = minIndex(groups.length, distance);
        const row = costs.filter(line =>
            Math.abs(line.baseline - badge.baseline) < SAME_ROW_EM * line.em);
        prefixes[best] = `${loyaltyCost(row)} `;
    }
    return groups.map((group, index) => prefixes[index] + join(group)).join('\n');
}
