import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { withFooter } from './footer.js';

const NAMES = ['Ann Artist', 'Bo Painter', 'TVP'];
const face = (template, extra = {}) => ({ template, name: 'Bear', illustrator: 'Ann Artist', setCode: 'TST', ...extra });

function many(count, make) {
    return Array.from({ length: count }, (_, index) => make(index));
}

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
