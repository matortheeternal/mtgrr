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
    test('are counted but not scored', () => {
        const meld = { ...KEY, options: { meldStyle: 'top' } };
        const rows = [{ image: 'a.jpg', key: KEY }, { image: 'b.jpg', key: meld }];
        const report = score(rows, new Map([['a.jpg', KEY], ['b.jpg', predict({ name: 'Wrong' })]]));
        assert.equal(report.images, 1);
        assert.equal(report.imageErrors, 0);
        assert.equal(report.meldHalvesSkipped, 1);
    });
});
