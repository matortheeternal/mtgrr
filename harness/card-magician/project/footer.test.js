import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { creditNames, footerFields, withFooter } from './footer.js';

const NAMES = ['Ann Artist', 'Bo Painter', 'TVP'];
const face = (template, extra = {}) => ({ template, name: 'Bear', illustrator: 'Ann Artist', setCode: 'TST', ...extra });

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

describe('withFooter', () => {
    test('sets only fields the face\'s template shows', () => {
        for (let index = 0; index < 300; index++) {
            const { card } = withFooter({ front: face('magic/Classic/Main') }, `d${index}`, 's', NAMES);
            for (const field of ['designer', 'language', 'footnote', 'setCode'])
                assert.ok(card.front[field] === undefined || field === 'setCode', `${field} on a Classic face`);
        }
        const fields = many(300, index => withFooter({ front: face('magic/M15/Main') }, `d${index}`, 's', NAMES).card.front);
        assert.ok(fields.some(front => front.designer) && fields.some(front => front.language));
    });

    test('numbers a double-faced card\'s faces a and b', () => {
        const numbered = many(300, index => withFooter(
            { front: face('magic/M15/Main'), back: face('magic/M15/Main') }, `d${index}`, 's', NAMES).card)
            .filter(card => /^\d+a$/.test(card.front.collectorNumber ?? ''));
        assert.ok(numbered.length);
        for (const card of numbered) assert.equal(card.back.collectorNumber, card.front.collectorNumber.replace(/a$/, 'b'));
    });

    test('fills a missing illustrator and set code, and keeps the design\'s', () => {
        for (let index = 0; index < 100; index++) {
            const { card } = withFooter({ front: face('magic/M15/Main', { illustrator: '', setCode: '' }) }, `d${index}`, 's', NAMES);
            assert.ok(NAMES.includes(card.front.illustrator));
            assert.match(card.front.setCode, /^[A-Z]{1,5}\d?$/);
            const kept = withFooter({ front: face('magic/M15/Main') }, `d${index}`, 's', NAMES).card.front;
            assert.equal(kept.illustrator, 'Ann Artist');
            assert.equal(kept.setCode, 'TST');
        }
    });

    test('leaves cards outside the rate alone', () => {
        const card = { front: face('magic/M15/Main') };
        assert.deepEqual(withFooter(card, 'd', 's', NAMES, 0), { card, project: {} });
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
