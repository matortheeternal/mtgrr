import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { faceOptions, optionIds, optionValue, setOptions, templateOptions, withOptions } from './options.js';

const MAIN = 'magic/M15/Main';
const face = (template = MAIN, extra = {}) => ({ template, name: 'Bear', ...extra });
const constant = value => () => value;

function sampled(template, count, rates, extra) {
    return Array.from({ length: count }, (_, index) => faceOptions(face(template, extra), `k${index}`, rates));
}

describe('templateOptions', () => {
    test('lists the options panel and the card stamp where the form has one', () => {
        const ids = optionIds(MAIN);
        assert.ok(ids.includes('frame') && ids.includes('borderColor') && ids.includes('cardStamp'));
        assert.ok(!optionIds('magic/Classic/Main').includes('cardStamp'));
        assert.deepEqual(templateOptions('magic/Unknown'), []);
    });

    test('takes a template\'s own field values as defaults', () => {
        const center = templateOptions('magic/M15/Token').find(option => option.id === 'centerText');
        assert.equal(center.default, 'short');
    });
});

describe('optionValue', () => {
    const option = id => templateOptions(MAIN).find(entry => entry.id === id);

    test('never picks the default or Auto', () => {
        for (let index = 0; index < 200; index++) {
            const random = constant(index / 200);
            assert.notEqual(optionValue(option('frame'), random), 'auto');
            assert.notEqual(optionValue(option('cardStamp'), random), 'autodetect');
            assert.notEqual(optionValue(option('symbolOrder'), random), 'standard');
        }
    });

    test('borders are presets or any hex color', () => {
        assert.match(optionValue(option('borderColor'), constant(0.1)), /^#[0-9a-f]{6}$/);
        assert.ok(['black', 'white', 'silver', 'gold'].includes(optionValue(option('borderColor'), constant(0.9))));
    });

    test('fit options are pixel sizes in range', () => {
        assert.equal(optionValue(option('chopTop'), constant(0)), '4');
        assert.equal(optionValue(option('maxFontSize'), constant(0.999)), '26');
    });

    test('multiselect and checkbox options are non-empty sets', () => {
        assert.ok(optionValue(option('hybridStyle'), Math.random).length > 0);
        const frames = optionValue(templateOptions('magic/M15/Token').find(entry => entry.id === 'otherFrameOptions'), Math.random);
        assert.deepEqual(Object.keys(frames).sort(), ['hideSymbol', 'tall']);
        assert.ok(Object.values(frames).some(Boolean));
    });
});

describe('faceOptions', () => {
    test('sets style options on about the given share of faces, one to three each', () => {
        const faces = sampled(MAIN, 1000, { style: 0.4 });
        const styled = faces.filter(values => Object.keys(values).length);
        assert.ok(styled.length > 340 && styled.length < 460, `${styled.length} styled`);
        assert.ok(styled.every(values => Object.keys(values).length <= 3));
        assert.ok(faces.every(values => !('chopTop' in values || 'maxFontSize' in values)));
    });

    test('fit options come on their own', () => {
        const faces = sampled(MAIN, 500, { fit: 1 });
        const fitIds = new Set(['chopTop', 'chopBottom', 'maxFontSize', 'centerText']);
        assert.ok(faces.every(values => Object.keys(values).length && Object.keys(values).every(id => fitIds.has(id))));
    });

    test('draws every frame on some faces', () => {
        const frames = new Set(sampled(MAIN, 2000, { style: 1 }).map(values => values.frame).filter(Boolean));
        assert.deepEqual([...frames].sort(), ['clear', 'devoid', 'extended', 'fnm', 'inverted', 'planeshifted', 'standard']);
    });

    test('keeps options the converter set', () => {
        const faces = sampled('magic/M15/Land', 200, { style: 1 }, { frame: 'snow' });
        assert.ok(faces.every(values => !('frame' in values)));
    });

    test('is the same for the same key', () => {
        assert.deepEqual(faceOptions(face(), 'same', { style: 1, fit: 1 }), faceOptions(face(), 'same', { style: 1, fit: 1 }));
    });
});

describe('withOptions', () => {
    test('styles each face from its own template and leaves the input alone', () => {
        const card = { front: face(MAIN), back: face('magic/M15/Walker') };
        const styled = withOptions(card, 'd', 's', { style: 1, fit: 1 });
        assert.deepEqual(card, { front: face(MAIN), back: face('magic/M15/Walker') });
        assert.ok(Object.keys(setOptions(styled.front)).length);
        assert.ok(Object.keys(setOptions(styled.back)).every(id => optionIds('magic/M15/Walker').includes(id)));
    });

    test('returns the card itself at zero rates', () => {
        const card = { front: face() };
        assert.equal(withOptions(card, 'd', 's', {}), card);
    });

    test('gives an adventure\'s frame and page style a share of their own', () => {
        const adventure = { template: 'magic/M15/Adventure' };
        const counts = { frame: 0, pageStyle: 0, spotlight: 0 };
        for (let index = 0; index < 1000; index++) {
            const values = faceOptions(adventure, `a${index}`, { style: 0.2 });
            if (values.frame) counts.frame++;
            if (values.frame === 'spotlight') counts.spotlight++;
            if (values.pageStyle) counts.pageStyle++;
        }
        assert.ok(counts.frame > 230 && counts.pageStyle > 230 && counts.spotlight > 70, JSON.stringify(counts));
        assert.deepEqual(faceOptions(adventure, 'a1', { style: 0 }), {});
    });
});

test('nested-menu options pick from their groups; watermarkStyle is not set', () => {
    const option = { id: 'watermarkStyle', type: 'nested-menu', choices: [
        { id: 'auto', computed: true }, { group: 'Dark', items: [{ id: 'dark/auto' }, { id: 'dark/blue' }] }] };
    const values = new Set();
    for (let i = 0; i < 20; i++) values.add(optionValue(option, () => i / 20));
    assert.deepEqual([...values].sort(), ['dark/auto', 'dark/blue']);
    let marked = 0, plain = 0;
    for (let i = 0; i < 2000; i++) {
        marked += Boolean(faceOptions({ template: 'magic/M15/Main', watermark: 'mana/w' }, `k${i}`, { style: 1 }).watermarkStyle);
        plain += Boolean(faceOptions({ template: 'magic/M15/Main' }, `k${i}`, { style: 1 }).watermarkStyle);
    }
    assert.equal(marked, 0);
    assert.equal(plain, 0);
});
