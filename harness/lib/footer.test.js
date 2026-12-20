import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { creditNames, footerFields } from './footer.js';

const NAMES = ['Ann Artist', 'Bo Painter', 'TVP'];

function many(count, make) {
    return Array.from({ length: count }, (_, index) => make(index));
}

describe('footerFields', () => {
    test('fills each field on about its share of cards', () => {
        const all = many(2000, index => footerFields({}, `k${index}`, NAMES));
        const share = field => all.filter(({ fields }) => Object.hasOwn(fields, field)).length / all.length;
        assert.ok(Math.abs(share('collectorNumber') - 0.85) < 0.05);
        assert.ok(Math.abs(share('designer') - 0.4) < 0.05);
        assert.ok(Math.abs(share('legalText') - 0.4) < 0.05);
        assert.ok(Math.abs(share('footnote') - 0.15) < 0.05);
        const after = all.filter(({ project }) => project.rarityOrder === 'after').length / all.length;
        assert.ok(Math.abs(after - 0.3) < 0.05);
    });

    test('writes collector numbers in several formats', () => {
        const numbers = many(2000, index => footerFields({}, `k${index}`, NAMES).fields.collectorNumber).filter(Boolean);
        for (const pattern of [/^\d{1,3}$/, /^\d{4}$/, /^\d{3}\/\d{3}$/, /^\d{3} \/ \d{3}$/, /★$/, /^TEST$/])
            assert.ok(numbers.some(number => pattern.test(number)), `no number like ${pattern}`);
    });

    test('credits no designer without names', () => {
        const all = many(300, index => footerFields({}, `k${index}`, []).fields);
        assert.ok(all.every(fields => !fields.designer));
    });

    test('writes pronouns or legal lines as footnotes', () => {
        const notes = many(2000, index => footerFields({}, `k${index}`, NAMES).fields.footnote).filter(Boolean);
        assert.ok(notes.some(note => /^(?:she|he|they)\//.test(note)));
        assert.ok(notes.some(note => /not for sale|playtest|proxy|©/i.test(note)));
    });
});

describe('creditNames', () => {
    test('collects illustrators and designers, skipping junk', () => {
        const designs = [
            { card: { front: { illustrator: 'Ann Artist' }, back: { illustrator: 'Bo Painter' } }, designer: 'TVP' },
            { card: { front: { illustrator: '' } }, designer: 'Aanginer!addtoken x;conjure:3;' }
        ];
        assert.deepEqual(creditNames(designs), ['Ann Artist', 'Bo Painter', 'TVP']);
    });
});
