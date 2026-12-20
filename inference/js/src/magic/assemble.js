import {
    SAME_ROW_EM, byPosition, joinAll, maxOf, minOf, paragraphs
} from './assembleText.js';
import { SAGAS, fieldsOf } from './assembleFields.js';
import { sagaPreText } from './sagaAssemble.js';

const STRAY_EM = 1.5;
const HALF_MARGIN_EM = 0.5;
const EMPTY_FIELDS = [
    'name', 'manaCost', 'typeLine', 'rulesText', 'flavorText', 'power', 'toughness',
    'loyalty', 'defense', 'preText', 'postText'
];
const STRAY_GAP_EM = 0.6;
const SINGLE_LINE_REGIONS = new Set(['name', 'type']);
const APOSTROPHE_DOUBLE = /’'|'’/gu;
const APOSTROPHE_SPACE = /(?<=[A-Za-z]) ’(?=(?:s|t|d|m|ll|re|ve)(?![\p{L}\p{N}_]))/gu;

const SUBPARTS = { 'magic/M15/Adventure': 'adventure', 'mse/m15-adventure': 'adventure' };
const TEXT_REGIONS = new Set(['rules', 'flavor']);
const CLASSES = new Set(['magic/M15/Class']);
const SUBTITLED = new Set(['magic/M20/Mechanic']);
const POST_TEXT_TEMPLATES = new Set(['magic/M15/SagaCreature']);
const CLASS_PRE_TEXT = '(Gain the next level as a sorcery to add its ability.)';
const FOLD_QUOTES = /[“”„‟″]/gu;
const FOLD_APOSTROPHES = /[‘’‚′]/gu;
const FOLD_DASHES = /[—–−]/gu;
const FOLD_ELLIPSIS = /…/gu;
const FOLD_SPACES = /\s+/gu;
const FOLD = [
    [FOLD_QUOTES, '"'], [FOLD_APOSTROPHES, '\''], [FOLD_DASHES, '-'],
    [FOLD_ELLIPSIS, '...'], [FOLD_SPACES, ' ']
];

const RARITY_LETTERS = {
    C: 'common', U: 'uncommon', R: 'rare', M: 'mythic', S: 'special', T: 'token',
    L: 'land', H: 'helper', E: 'emblem', A: 'ad'
};
const NUMBER_RARITY = /^([CURMSLT])(?=[ \p{Nd}★])|(?<=[\p{Nd}★ ])([CURMSLT])$/u;
const SYMBOL_SURE = 0.9;
const BASIC = /(?<![\p{L}\p{N}_])basic(?![\p{L}\p{N}_])/iu;

function printedRarity(lines) {
    for (const line of lines) {
        const letter = line.text.trim();
        if (line.region === 'rarity' && Object.hasOwn(RARITY_LETTERS, letter))
            return [RARITY_LETTERS[letter], 'footer'];
    }
    const numbers = lines.filter(line => line.region === 'number')
        .sort((a, b) => a.baseline - b.baseline);
    for (const line of numbers) {
        const match = NUMBER_RARITY.exec(line.text.trim());
        if (match) return [RARITY_LETTERS[match[1] || match[2]], 'number'];
    }
    return [null, null];
}

export function rarity(lines, symbol, confidence, layout, typeLine) {
    const [found, source] = printedRarity(lines);
    if (found) return { rarity: found, from: source, uncertain: false };
    if (layout === 'token') return { rarity: 'token', from: 'layout', uncertain: false };
    if (layout === 'land' && BASIC.test(typeLine || ''))
        return { rarity: 'land', from: 'layout', uncertain: false };
    return symbolRarity(symbol ?? null, confidence ?? null);
}

function symbolRarity(symbol, confidence) {
    return {
        rarity: symbol,
        from: symbol ? 'symbol' : null,
        uncertain: symbol !== null && confidence !== null && confidence < SYMBOL_SURE
    };
}

function splitParts(lines, template) {
    const part = SUBPARTS[template];
    const names = byPosition(lines.filter(line => line.region === 'name'));
    if (!part || names.length < 2) return { '': lines };
    const sub = names[1];
    const text = lines.filter(line => TEXT_REGIONS.has(line.region));
    const rights = text.filter(line => line.right <= sub.left).map(line => line.right);
    const lefts = text.filter(line => line.left >= sub.right).map(line => line.left);
    const mainRight = maxOf(rights, null);
    const mainLeft = minOf(lefts, Infinity);
    const inPart = line => {
        const beside = mainRight === null ? line.left < mainLeft : line.left > mainRight;
        return line.region !== 'pt' && line.region !== 'loyalty' && beside
            && line.baseline > sub.baseline - SAME_ROW_EM * sub.em;
    };
    return { '': lines.filter(line => !inPart(line)), [part]: lines.filter(inPart) };
}

function fold(text) {
    const folded = FOLD.reduce((out, [pattern, to]) => out.replace(pattern, to), text);
    return folded.trim();
}

function standardPreText(lines, template) {
    if (SAGAS.has(template)) return sagaPreText(lines);
    if (CLASSES.has(template)) return CLASS_PRE_TEXT;
    if (SUBTITLED.has(template)) return '';
    return null;
}

function preText(pre, lines, template) {
    const standard = standardPreText(lines, template);
    if (standard === null) return null;
    const text = joinAll(paragraphs(pre));
    return !text || fold(text) === fold(standard) ? null : text;
}

function postTextSplit(lines, template) {
    const types = lines.filter(line => line.region === 'type').map(line => line.baseline);
    if (!POST_TEXT_TEMPLATES.has(template) || !types.length) return [[], lines];
    const below = Math.max(...types);
    const isPost = line => line.region === 'rules' && line.baseline > below;
    return [lines.filter(isPost), lines.filter(line => !isPost(line))];
}

function mend(text) {
    return text.replace(APOSTROPHE_DOUBLE, '’').replace(APOSTROPHE_SPACE, '’');
}

function isWide(line) {
    return line.right - line.left >= STRAY_EM * line.em;
}

function isStray(line, lines) {
    if (!SINGLE_LINE_REGIONS.has(line.region) || isWide(line)) return false;
    const row = lines.filter(other => other !== line && other.region === line.region
        && Math.abs(other.baseline - line.baseline)
            < SAME_ROW_EM * Math.min(other.em, line.em));
    if (!row.some(isWide)) return false;
    const gap = Math.min(...row.map(other =>
        Math.max(other.left - line.right, line.left - other.right)));
    return gap > STRAY_GAP_EM * line.em;
}

function cleaned(given) {
    const mended = given.filter(line => line.text !== null && line.text !== undefined)
        .map(line => ({ ...line, text: mend(line.text) }));
    return mended.filter(line => !isStray(line, mended));
}

export function halfLine(lines) {
    const names = lines.filter(line => line.region === 'name')
        .sort((a, b) => a.left - b.left);
    if (names.length < 2) return null;
    const last = names.at(-1);
    return last.left - HALF_MARGIN_EM * last.em;
}

export function halves(lines) {
    const middle = halfLine(lines);
    if (middle === null) return [lines, []];
    return [
        lines.filter(line => line.right <= middle),
        lines.filter(line => line.left >= middle)
    ];
}

export function assembleParts(parts, template) {
    const fields = Object.fromEntries(EMPTY_FIELDS.map(field => [field, null]));
    const assembled = Object.entries(parts)
        .map(([name, lines]) => [name, fieldsOf(cleaned(lines), template)]);
    return { fields, parts: Object.fromEntries(assembled) };
}

export function assemble(given, template) {
    const kept = cleaned(given);
    const pre = kept.filter(line => line.region === 'pre');
    const notPre = kept.filter(line => line.region !== 'pre');
    const [post, lines] = postTextSplit(notPre, template);
    const { '': main, ...parts } = splitParts(lines, template);
    const result = { fields: fieldsOf(main, template) };
    result.fields.preText = preText(pre, lines, template);
    result.fields.postText = joinAll(paragraphs(post)) || null;
    if (Object.keys(parts).length) {
        result.parts = Object.fromEntries(Object.entries(parts)
            .map(([name, partLines]) => [name, fieldsOf(partLines, template, false)]));
    }
    return result;
}
