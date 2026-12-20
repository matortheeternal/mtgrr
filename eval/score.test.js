import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { compareImage, editDistance, normalize, score } from './score.js';

const KEY = {
    layout: 'main', template: 'magic/M15/Main',
    fields: {
        name: 'Bear', manaCost: '{1}{G}', typeLine: 'Creature — Bear',
        rulesText: 'Trample\nWhen this enters, draw a card.', flavorText: '"Grr."',
        power: '2', toughness: '2', loyalty: null, colorIndicator: null, rarity: 'common'
    }
};

function predict(fields, extra = {}) {
    return { ...KEY, ...extra, fields: { ...KEY.fields, ...fields } };
}

function wrongFields(prediction) {
    return compareImage(KEY, prediction).filter(result => !result.correct).map(result => result.field);
}

describe('normalize', () => {
    test('folds drawn typography and spacing but keeps paragraphs', () => {
        assert.equal(normalize('“Grr.” —  it’s  \n\n• done…'), '"Grr." - it\'s\n• done...');
        assert.equal(normalize(null), normalize(''));
        assert.equal(normalize(['W', 'U']), 'W,U');
    });
});

describe('compareImage', () => {
    test('accepts the key itself and curly-quoted text', () => {
        assert.deepEqual(wrongFields(KEY), []);
        assert.deepEqual(wrongFields(predict({ flavorText: '“Grr.”' })), []);
    });

    test('flags a misplaced paragraph break as a rules-text error', () => {
        assert.deepEqual(wrongFields(predict({ rulesText: 'Trample When this enters,\ndraw a card.' })), ['rulesText']);
    });

    test('counts an original Ravnica watermark as the current guild', () => {
        const key = { ...KEY, fields: { ...KEY.fields, watermark: 'og-ravnica/dimir' } };
        assert.deepEqual(compareImage(key, predict({ watermark: 'ravnica/dimir' })).filter(r => !r.correct), []);
        assert.equal(compareImage(key, predict({ watermark: 'ravnica/golgari' })).filter(r => !r.correct).length, 1);
    });

    test('scores parts and the template', () => {
        const key = { ...KEY, layout: 'adventure', parts: { adventure: { name: 'Swipe', rulesText: 'Deal 1.' } } };
        const prediction = { ...key, template: 'magic/M15/Walker', parts: { adventure: { name: 'Swipe', rulesText: 'Deal 2.' } } };
        const wrong = compareImage(key, prediction).filter(result => !result.correct).map(result => result.field);
        assert.deepEqual(wrong.sort(), ['adventure.rulesText', 'template']);
    });

    test('takes the artist from the footer, without the label Classic templates print', () => {
        const wrong = (key, illustrator) => compareImage(key, { ...key, fields: { ...key.fields, illustrator } })
            .filter(result => !result.correct).map(result => result.field);
        const m15 = { ...KEY, footer: { illustrator: 'Ota Pic', number: '0028' } };
        assert.deepEqual(wrong(m15, 'Ota Pic'), []);
        assert.deepEqual(wrong(m15, 'Ota Plc'), ['illustrator']);
        const split = { ...KEY, template: 'magic/Classic/Split', footer: { illustrator: 'Illus. Zao LiIllus. Zao Li' } };
        assert.deepEqual(wrong(split, 'Zao Li'), []);
        assert.deepEqual(wrong({ ...KEY, footer: { number: '1' } }, null), []);
        const m15Split = { ...KEY, template: 'magic/M15/Split', footer: { illustrator: 'Kev WalkerKev Walker' } };
        assert.deepEqual(wrong(m15Split, 'Kev Walker'), []);
        const labelled = { ...KEY, template: 'magic/Classic/Token', footer: { illustrator: 'Illus. Illus. rk post' } };
        assert.deepEqual(wrong(labelled, 'Illus. rk post'), []);
    });
});

describe('alike layouts', () => {
    test('a MechanicEmblem card\'s emblem and reminder layouts are one', () => {
        const key = { ...KEY, layout: 'emblem', template: 'magic/M20/MechanicEmblem' };
        assert.deepEqual(compareImage(key, { ...key, layout: 'reminder' }).filter(r => !r.correct), []);
        assert.equal(compareImage(key, { ...key, layout: 'main' }).filter(r => !r.correct).length, 1);
    });
});

describe('out of scope', () => {
    test('text with an accented letter is counted but not scored', () => {
        const key = { ...KEY, fields: { ...KEY.fields, name: 'Séance Bear', rulesText: 'Æther burst' } };
        const report = score([{ image: 'a.jpg', key }], new Map([['a.jpg', KEY]]));
        assert.equal(report.imageErrors, 0);
        assert.equal(report.outOfScope, 2);
        assert.equal(report.fields.name, undefined);
        assert.equal(report.reading.characters, 0);
    });

    test('typography outside ASCII stays in scope', () => {
        assert.deepEqual(wrongFields(predict({ typeLine: 'Creature — Bean' })), ['typeLine']);
    });
});

describe('score', () => {
    test('counts an image once however many fields are wrong, and flavor separately', () => {
        const rows = [
            { image: 'a.jpg', key: KEY },
            { image: 'b.jpg', key: KEY },
            { image: 'c.jpg', key: KEY },
            { image: 'd.jpg', key: KEY }
        ];
        const predictions = new Map([
            ['a.jpg', KEY],
            ['b.jpg', predict({ name: 'Beer', power: '3' })],
            ['c.jpg', predict({ flavorText: 'Grr' })]
        ]);
        const report = score(rows, predictions);
        assert.equal(report.imageErrors, 2);
        assert.equal(report.missing, 1);
        assert.equal(report.flavorErrors, 2);
        assert.equal(report.errorsPer100, 50);
        assert.equal(report.fields.name.errors, 2);
        assert.equal(report.fields.name.edits, 1 + 4);
    });

    test('measures edit distance in characters', () => {
        assert.equal(editDistance('kitten', 'sitting'), 3);
        assert.equal(editDistance('{G}', ''), 3);
    });
});

describe('compareReading', () => {
    test('ignores line structure and the rules/flavor split but not the words', async () => {
        const { compareReading } = await import('./score.js');
        const wrapped = predict({ rulesText: 'Trample\nWhen this enters,\ndraw a card.\n“Grr.”', flavorText: null });
        assert.equal(compareReading(KEY, wrapped).edits, 0);
        assert.equal(compareReading(KEY, predict({ rulesText: 'Trample When this enters, draw a cart.' })).edits, 1);
    });
});

describe('meld halves', () => {
    const top = { ...KEY, options: { meldStyle: 'top' } };
    const bottom = { ...KEY, options: { meldStyle: 'bottom' } };

    test('a top half is scored on its name and mana cost', () => {
        const unseen = { ...predict({ typeLine: null, rulesText: null, power: null }), meldStyle: 'top' };
        assert.equal(compareImage(top, unseen).filter(result => !result.correct).length, 0);
        const misread = { ...predict({ name: 'Wrong' }), meldStyle: 'top' };
        assert.deepEqual(compareImage(top, misread).filter(result => !result.correct).map(result => result.field),
            ['name']);
    });

    test('a bottom half is scored on the rest', () => {
        const unseen = { ...predict({ name: null, manaCost: null }), meldStyle: 'bottom' };
        assert.equal(compareImage(bottom, unseen).filter(result => !result.correct).length, 0);
    });

    test('a layout a half does not show is main', () => {
        const land = { ...top, layout: 'land' };
        assert.equal(compareImage(land, { ...KEY, meldStyle: 'top' }).filter(result => !result.correct).length, 0);
        const transform = { ...bottom, layout: 'transform' };
        assert.equal(compareImage(transform, { ...KEY, meldStyle: 'bottom' }).filter(result => !result.correct).length, 0);
    });

    test('the half is scored', () => {
        const report = score([{ image: 'a.jpg', key: top }], new Map([['a.jpg', { ...KEY, meldStyle: 'bottom' }]]));
        assert.equal(report.meldHalves, 1);
        assert.equal(report.imageErrors, 1);
        assert.deepEqual(report.failures[0].fields.map(field => field.field), ['meldStyle']);
    });
});
