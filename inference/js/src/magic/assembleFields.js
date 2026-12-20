import {
    SAME_ROW_EM, byPosition, endedShort, glue, joinAll, maxOf, paragraphs, rows,
    walkerText
} from './assembleText.js';
import { levelBands, levelerText } from './levelAssemble.js';
import { sagaText } from './sagaAssemble.js';

export const SAGAS = new Set([
    'magic/M15/Saga', 'magic/M15/SagaCreature', 'mse/m15-saga'
]);
const BATTLES = new Set(['magic/M15/Battle', 'mse/m15-mainframe-battles']);
const TEXT_REGIONS = new Set(['rules', 'flavor']);
const FIELD_REGIONS = [['name', 'name'], ['cost', 'manaCost'], ['type', 'typeLine']];
const TYPE_DASH_EM = 3;
const FLAVOR_COLUMN_EM = 0.5;
const DASH_AT_END = /[—-]\s*$/u;
const DASH_AT_START = /^\s*[—-]/u;
const WHITESPACE = /\s+/gu;

function textOf(lines, template) {
    const rules = lines.filter(line => line.region === 'rules');
    const costs = lines.filter(line => line.region === 'loyaltyCost');
    const badges = lines.filter(line => line.region === 'chapter');
    if (costs.length) return walkerText(rules, costs);
    if (SAGAS.has(template) || badges.length) return sagaText(rules, badges, template);
    return joinAll(paragraphs(rules));
}

function flavorOf(lines) {
    const flavor = lines.filter(line => line.region === 'flavor');
    const right = maxOf(lines.filter(line => TEXT_REGIONS.has(line.region))
        .map(line => line.right), 0);
    const result = [];
    let last = null;
    for (const row of rows(flavor)) {
        const attribution = row.text.startsWith('—') || row.text.startsWith('-');
        const wraps = result.length && !attribution && !endedShort(last, row, right);
        last = row;
        if (wraps) {
            result[result.length - 1] += glue(result.at(-1), row.text) + row.text;
            continue;
        }
        result.push(row.text);
    }
    return result.join('\n') || null;
}

function splitCosts(column) {
    return Array.from({ length: column.length + 1 }, (_, cut) =>
        column.slice(0, cut).filter(line => line.region === 'flavor').length
        + column.slice(cut).filter(line => line.region === 'rules').length);
}

function bestCut(column) {
    const costs = splitCosts(column);
    const cheapest = Math.min(...costs);
    const gap = cut => (cut > 0 && cut < column.length
        ? column[cut].baseline - column[cut - 1].baseline : 0);
    let best = null;
    costs.forEach((cost, cut) => {
        if (cost === cheapest && (best === null || gap(cut) > gap(best))) best = cut;
    });
    return best;
}

function openReminder(column, cut) {
    const text = column.slice(0, cut).map(line => line.text).join('');
    return text.split('(').length > text.split(')').length;
}

function flavorSplit(lines) {
    const flavor = lines.filter(line => line.region === 'flavor');
    if (!flavor.length) return lines;
    const left = Math.min(...flavor.map(line => line.left));
    const column = byPosition(lines.filter(line =>
        TEXT_REGIONS.has(line.region)
        && line.left >= left - FLAVOR_COLUMN_EM * line.em));
    let cut = bestCut(column);
    while (cut < column.length && openReminder(column, cut))
        cut += 1;
    const regions = new Map(column.map((line, index) =>
        [line, index < cut ? 'rules' : 'flavor']));
    return lines.map(line => ({ ...line, region: regions.get(line) ?? line.region }));
}

function typeGlue(text, line, last) {
    const em = Math.min(line.em, last.em);
    const apart = Math.abs(line.baseline - last.baseline) < SAME_ROW_EM * em
        && line.left - last.right > TYPE_DASH_EM * em;
    const dashed = DASH_AT_END.test(text) || DASH_AT_START.test(line.text);
    return apart && !dashed ? ' — ' : ' ';
}

function typeLine(found) {
    let text = '';
    let last = null;
    for (const line of found) {
        if (!line.text) continue;
        if (last !== null) text += typeGlue(text, line, last);
        text += line.text;
        last = line;
    }
    return text;
}

function splitNameCost(fields) {
    const name = fields.name || '';
    const start = name.indexOf('{');
    if (start < 0) return;
    const cost = name.slice(start).replace(WHITESPACE, '');
    fields.name = name.slice(0, start).trim() || null;
    fields.manaCost = fields.manaCost || cost;
}

function regionText(lines, region) {
    return lines.filter(line => line.region === region).map(line => line.text)
        .join(' ') || null;
}

function boxesOf(lines, template) {
    const loyalty = regionText(lines, 'loyalty');
    const defense = regionText(lines, 'defense');
    if (BATTLES.has(template) && !defense) return { loyalty: null, defense: loyalty };
    return { loyalty, defense };
}

function statsOf(lines, stats, template) {
    const pt = byPosition(stats.filter(line => line.region === 'pt'))
        .map(line => line.text).join(' ');
    const slash = pt.indexOf('/');
    const power = slash < 0 ? pt : pt.slice(0, slash);
    const toughness = slash < 0 ? '' : pt.slice(slash + 1);
    return {
        power: power.trim() || null,
        toughness: toughness.trim() || null,
        ...boxesOf(lines, template)
    };
}

function rulesOf(lines, template) {
    const levels = levelBands(lines);
    if (!levels) return { rulesText: textOf(lines, template) || null, stats: lines };
    const banded = new Set(levels[0].flatMap(([, band]) => band));
    return {
        rulesText: levelerText(...levels) || null,
        stats: lines.filter(line => !banded.has(line))
    };
}

export function fieldsOf(given, template, withStats = true) {
    const lines = flavorSplit(given);
    const fields = {};
    for (const [region, field] of FIELD_REGIONS) {
        const found = byPosition(lines.filter(line => line.region === region));
        const joiner = region === 'cost' ? '' : ' ';
        fields[field] = (region === 'type' ? typeLine(found)
            : found.map(line => line.text).join(joiner)) || null;
    }
    splitNameCost(fields);
    const { rulesText, stats } = rulesOf(lines, template);
    fields.rulesText = rulesText;
    fields.flavorText = flavorOf(lines);
    if (!withStats) 
        return { ...fields, power: null, toughness: null, loyalty: null, defense: null };
    
    return { ...fields, ...statsOf(lines, stats, template) };
}
