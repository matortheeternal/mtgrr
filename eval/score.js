// Scores predicted card fields against a dataset split's answer keys.
//
// An image counts as an error when any primary field differs from its key
// after typography folding (CM draws straight quotes curly, and so on). Text
// keeps its line structure: a paragraph break in the wrong place is an error.
// Flavor text is scored but reported separately. A saga's or class's own
// reminder (preText) and a saga creature's post text are primary, as they can
// hold abilities ("Read ahead"); the reminder CM writes itself when a card
// sets none (answer-key autoText) is not scored, so reading it as anything
// else is a preText error.
//
// The first release reads English designs only: text with a letter outside
// ASCII (an accent, Æ) is out of scope, counted but not scored.

export const PRIMARY_FIELDS = [
    'layout', 'template', 'name', 'manaCost', 'typeLine', 'rulesText', 'preText', 'postText',
    'power', 'toughness', 'loyalty', 'defense', 'colorIndicator', 'rarity', 'watermark', 'illustrator'
];
const PART_FIELDS = ['name', 'manaCost', 'typeLine', 'rulesText', 'power', 'toughness', 'loyalty', 'defense'];
const SHARED_FIELDS = ['fuseText', 'roomText'];
const TEXT_FIELDS = new Set([
    'name', 'typeLine', 'rulesText', 'preText', 'postText', 'flavorText', 'fuseText', 'roomText', 'illustrator'
]);
const CREDIT_LABEL = /^Illus\.\s*/;
const OUT_OF_SCOPE = /(?![A-Za-z])\p{L}/u;

const TYPOGRAPHY = [
    [/[“”„‟″]/g, '"'],
    [/[‘’‚′]/g, "'"],
    [/[—–−]/g, '-'],
    [/…/g, '...'],
    [/[\u200b-\u200d\u2060\ufeff\ufe0e\ufe0f]/g, ''],
    [/[^\S\n]+/g, ' ']
];

/** The form two values are compared in. Null, '' and whitespace are all "no value". */
export function normalize(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.join(',');
    const text = TYPOGRAPHY.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement),
        String(value).normalize('NFC'));
    return text.split('\n').map(line => line.trim()).filter(Boolean).join('\n');
}

// The original Ravnica guild watermarks are the same guilds as the current
// ones: CM draws og-ravnica/X and ravnica/X alike enough that neither the
// visual model nor a reader can tell them apart.
function normalizeField(field, value) {
    const text = normalize(value);
    return field === 'watermark' ? text.replace(/^og-ravnica\//, 'ravnica/') : text;
}

/** Character edit distance, for the error rate of near misses. */
export function editDistance(a, b) {
    const left = [...a];
    const right = [...b];
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let i = 1; i <= left.length; i++) {
        const current = [i];
        for (let j = 1; j <= right.length; j++) {
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
                previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
        }
        previous = current;
    }
    return previous[right.length];
}

// The artist an answer key's footer credits. Keys hold it only as drawn:
// each half of a split card prints it, and Card Magician's Classic templates
// print "Illus." before it.
function creditedIllustrator(key) {
    const drawn = key?.footer?.illustrator;
    if (!drawn) return null;
    const half = drawn.slice(0, drawn.length / 2);
    const once = half + half === drawn ? half : drawn;
    return key.template?.startsWith('magic/Classic/') ? once.replace(CREDIT_LABEL, '') : once;
}

// Every scored field of a key or prediction, flattened: "rulesText",
// "adventure.name", "shared.roomText", "flavorText".
function flatten(record) {
    const fields = record?.fields ?? {};
    const flat = {};
    for (const field of PRIMARY_FIELDS) {
        flat[field] = field === 'layout' || field === 'template' ? record?.[field] : fields[field];
    }
    flat.illustrator ??= creditedIllustrator(record);
    flat.meldStyle = record?.options?.meldStyle ?? record?.meldStyle;
    flat.flavorText = fields.flavorText;
    for (const [part, partFields] of Object.entries(record?.parts ?? {})) {
        for (const field of PART_FIELDS) flat[`${part}.${field}`] = partFields[field];
        flat[`${part}.flavorText`] = partFields.flavorText;
    }
    for (const field of SHARED_FIELDS) {
        if (record?.shared && field in record.shared) flat[`shared.${field}`] = record.shared[field];
    }
    return flat;
}

// A meld card's half (meldStyle top or bottom) is drawn sideways and shows
// part of its face: the top half its name and mana cost, the bottom half the
// rest. Only what a half shows is scored (user, 2026-12-19). The layouts a
// half can't show are main: a transforming face's symbol is on the name bar,
// and a land is known by its type line.
const MELD_TOP_FIELDS = new Set(['layout', 'template', 'meldStyle', 'name', 'manaCost']);
const MELD_HIDDEN_LAYOUTS = { top: ['land'], bottom: ['transform'] };

export function meldStyle(key) {
    return key?.options?.meldStyle ?? null;
}

// Card Magician's MechanicEmblem template draws its emblem and reminder
// layouts alike.
const ALIKE_LAYOUTS = { 'magic/M20/MechanicEmblem': { emblem: 'reminder' } };

function shownLayout(key, layout) {
    if (MELD_HIDDEN_LAYOUTS[meldStyle(key)]?.includes(layout)) return 'main';
    return ALIKE_LAYOUTS[key?.template]?.[layout] ?? layout;
}

function shown(key, field) {
    const half = meldStyle(key);
    if (!half) return true;
    return (half === 'top') === MELD_TOP_FIELDS.has(field)
        || ['layout', 'template', 'meldStyle'].includes(field);
}

function isPrimary(field) {
    return !field.endsWith('flavorText');
}

function baseField(field) {
    return field.split('.').at(-1);
}

/** Compares one prediction with its key; returns the fields that differ. */
export function compareImage(key, prediction) {
    const expected = flatten(key);
    expected.layout = shownLayout(key, expected.layout);
    const predicted = flatten(prediction);
    predicted.layout = ALIKE_LAYOUTS[key?.template]?.[predicted.layout] ?? predicted.layout;
    const fields = new Set([...Object.keys(expected), ...Object.keys(predicted)]);
    const results = [];
    for (const field of [...fields].filter(name => shown(key, name))) {
        const want = normalizeField(field, expected[field]);
        const got = normalizeField(field, predicted[field]);
        const isText = TEXT_FIELDS.has(baseField(field));
        if (isText && OUT_OF_SCOPE.test(want)) {
            results.push({ field, primary: isPrimary(field), correct: true, outOfScope: true });
            continue;
        }
        const result = { field, primary: isPrimary(field), correct: want === got };
        if (isText) {
            result.characters = [...want].length;
            result.edits = result.correct ? 0 : editDistance(want, got);
        }
        if (!result.correct) Object.assign(result, { expected: want, predicted: got });
        results.push(result);
    }
    return results;
}

// Reading diagnostic: the text box's content (rules then flavor text, for the
// face and each part) with line structure ignored. It separates reading
// errors from assembly errors (paragraphs, the rules/flavor split).
function textBox(record) {
    const boxes = [record?.fields, ...Object.values(record?.parts ?? {})];
    return boxes.flatMap(fields => [fields?.rulesText, fields?.flavorText])
        .map(normalize).filter(Boolean).join(' ').replace(/\s+/g, ' ');
}

export function compareReading(key, prediction) {
    if (meldStyle(key) === 'top') return { characters: 0, edits: 0 };
    const want = textBox(key);
    if (OUT_OF_SCOPE.test(want)) return { characters: 0, edits: 0, outOfScope: true };
    const got = textBox(prediction);
    return { characters: [...want].length, edits: want === got ? 0 : editDistance(want, got) };
}

function tally(table, key) {
    return table[key] ??= { images: 0, errors: 0 };
}

/**
 * @param {object[]} indexRows - The split's index lines ({image, key, ...}).
 * @param {Map<string, object>} predictions - Predictions by index image path.
 */
export function score(indexRows, predictions) {
    const report = {
        images: 0, imageErrors: 0, missing: 0, flavorErrors: 0, meldHalves: 0, outOfScope: 0,
        reading: { errors: 0, characters: 0, edits: 0 },
        fields: {}, layouts: {}, failures: []
    };
    for (const row of indexRows) {
        if (meldStyle(row.key)) report.meldHalves++;
        const prediction = predictions.get(row.image);
        report.images++;
        if (!prediction) report.missing++;
        const results = compareImage(row.key, prediction);
        const wrong = results.filter(result => result.primary && !result.correct);
        report.outOfScope += results.filter(result => result.outOfScope).length;
        for (const result of results.filter(result => !result.outOfScope)) {
            const field = report.fields[baseField(result.field)] ??= { scored: 0, errors: 0, characters: 0, edits: 0 };
            field.scored++;
            if (!result.correct) field.errors++;
            field.characters += result.characters ?? 0;
            field.edits += result.edits ?? 0;
        }
        if (results.some(result => !result.primary && !result.correct)) report.flavorErrors++;
        const reading = compareReading(row.key, prediction);
        report.reading.characters += reading.characters;
        report.reading.edits += reading.edits;
        if (reading.edits) report.reading.errors++;
        const layout = tally(report.layouts, row.key.layout);
        layout.images++;
        if (wrong.length) {
            report.imageErrors++;
            layout.errors++;
            report.failures.push({ image: row.image, layout: row.key.layout, fields: wrong });
        }
    }
    report.errorsPer100 = report.images ? Math.round(report.imageErrors / report.images * 10000) / 100 : null;
    report.reading.characterErrorRate = report.reading.characters ? report.reading.edits / report.reading.characters : 0;
    for (const field of Object.values(report.fields)) {
        if (field.characters) field.characterErrorRate = field.edits / field.characters;
        else { delete field.characters; delete field.edits; }
    }
    return report;
}
