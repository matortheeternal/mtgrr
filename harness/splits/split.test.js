import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hashSplit, leakKeys, poolSplit } from './split.js';
import { balancedQuotas, sampleDesigns } from '../card-magician/designs/sample.js';

describe('hashSplit', () => {
    test('splits keys about 80/10/10 and always the same way', () => {
        const counts = { train: 0, val: 0, test: 0 };
        for (let index = 0; index < 10000; index++) counts[hashSplit(`key${index}`, 'salt')]++;
        assert.ok(Math.abs(counts.train - 8000) < 300, JSON.stringify(counts));
        assert.ok(Math.abs(counts.test - 1000) < 150, JSON.stringify(counts));
        assert.equal(hashSplit('key1', 'salt'), hashSplit('key1', 'salt'));
    });

    test('splits pools into disjoint parts', () => {
        const pool = Array.from({ length: 200 }, (_, index) => ({ id: `art${index}` }));
        const parts = ['train', 'val', 'test'].map(split => poolSplit(pool, item => item.id, split, 's'));
        assert.equal(parts.reduce((total, part) => total + part.length, 0), pool.length);
    });
});

describe('leakKeys', () => {
    test('keys cards by name and tokens by their whole text', () => {
        const card = { front: { name: 'Lightning Bolt!' }, back: { name: 'Other Side' } };
        assert.deepEqual(leakKeys({ card, layout: 'double-faced' }), ['lightning bolt', 'other side']);
        const token = { front: { name: 'Soldier', superType: 'Token Creature', subType: 'Soldier', rulesText: '' } };
        assert.deepEqual(leakKeys({ card: token, layout: 'token' }), ['soldier|token creature|soldier||']);
    });

    test('keys lands by name, type and illustrator', () => {
        const land = { front: { name: 'Forest', superType: 'Basic Land', subType: 'Forest', illustrator: 'J. Avon' } };
        assert.deepEqual(leakKeys({ card: land, layout: 'land' }), ['forest|basic land|forest|j avon']);
    });
});

describe('balancedQuotas', () => {
    test('shares the count evenly and passes a short layout\'s share on', () => {
        assert.deepEqual(balancedQuotas({ main: 100, saga: 100, class: 2 }, 30), { class: 2, main: 14, saga: 14 });
        assert.deepEqual(balancedQuotas({ main: 100, saga: 100 }, 31), { main: 15, saga: 16 });
    });
});

describe('sampleDesigns with a split', () => {
    // Each card converts to a main design named after it.
    const converter = {
        convert: card => ({ card: { front: { name: card.name, text: card.text } }, layout: card.layout ?? 'main', artSlots: [] })
    };
    async function* cards(list) {
        for (const [index, [set, card]] of list.entries()) yield { origin: { file: set, index }, card };
    }
    const splits = { 'A.json': 'train', 'B.json': 'test' };

    test('keeps only the split\'s sets and drops cards whose name is in train', async () => {
        const { designs, stats } = await sampleDesigns({
            cards: cards([
                ['B.json', { name: 'Reprint', text: 'new wording' }],
                ['A.json', { name: 'Reprint', text: 'old wording' }],
                ['A.json', { name: 'Train only' }],
                ['B.json', { name: 'Test only' }]
            ]),
            converter, count: 10, seed: 's', split: 'test',
            splitOf: origin => splits[origin.file], leakKeys
        });
        assert.deepEqual(designs.map(design => design.card.front.name), ['Test only']);
        assert.equal(stats.leaked, 1);
        assert.equal(designs[0].split, 'test');
    });

    test('samples layouts evenly when asked', async () => {
        const list = [
            ...Array.from({ length: 20 }, (_, index) => ['B.json', { name: `Main ${index}` }]),
            ...Array.from({ length: 3 }, (_, index) => ['B.json', { name: `Saga ${index}`, layout: 'saga' }])
        ];
        const { designs } = await sampleDesigns({
            cards: cards(list), converter, count: 6, seed: 's', split: 'test',
            splitOf: origin => splits[origin.file], balanceLayouts: true
        });
        assert.equal(designs.filter(design => design.layout === 'saga').length, 3);
        assert.equal(designs.length, 6);
    });
});
