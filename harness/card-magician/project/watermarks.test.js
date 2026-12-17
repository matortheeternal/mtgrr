import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { FULL_COLOR, WATERMARKS, basicWatermark, withWatermarks } from './watermarks.js';

const face = (rulesText, flavorText = '') => ({ template: 'magic/M15/Main', rulesText, flavorText });

describe('withWatermarks', () => {
    test('puts full-color watermarks only on faces without text', () => {
        const picked = { text: [], textless: [] };
        for (let index = 0; index < 400; index++) {
            const card = withWatermarks({ front: face('Flying'), back: face('') }, `d${index}`, 's', 1);
            picked.text.push(card.front.watermark);
            picked.textless.push(card.back.watermark);
        }
        assert.ok(picked.text.every(id => WATERMARKS.includes(id) && !FULL_COLOR.includes(id)));
        assert.ok(picked.textless.every(Boolean));
        const fullColor = picked.textless.filter(id => FULL_COLOR.includes(id)).length;
        assert.ok(fullColor > 250 && fullColor < 350, `${fullColor} of 400 full color`);
    });

    test('flavor text counts as text', () => {
        for (let index = 0; index < 100; index++) {
            const card = withWatermarks({ front: face('', '"A quote."') }, `d${index}`, 's', 1);
            assert.ok(!FULL_COLOR.includes(card.front.watermark));
        }
    });

    test('leaves other templates and the rate\'s other faces alone', () => {
        const card = { front: { ...face('Flying'), template: 'magic/M15/Walker' } };
        assert.equal(withWatermarks(card, 'd', 's', 1).front.watermark, undefined);
        assert.equal(withWatermarks({ front: face('Flying') }, 'd', 's', 0).front.watermark, undefined);
    });

    test('gives basic lands their own mana watermark, at any rate', () => {
        const basic = (subType, superType = 'Basic Land') => ({ ...face(''), superType, subType });
        assert.equal(withWatermarks({ front: basic('Forest') }, 'd', 's', 0).front.watermark, 'mana/g');
        assert.equal(basicWatermark(basic('Island', 'Basic Snow Land')), 'mana/u');
        assert.equal(basicWatermark(basic('Swamp Island')), 'mana-pair/ub');
        assert.equal(basicWatermark(basic('Forest Plains')), 'mana-pair/wg');
        assert.equal(basicWatermark(basic('Forest', 'Land')), null);
        const flavored = { ...basic('Forest'), flavorText: '"Grow."' };
        assert.equal(withWatermarks({ front: flavored }, 'd', 's', 1).front.watermark, undefined);
    });
});
