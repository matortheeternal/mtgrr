import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { regionKey } from './visibleText.js';

// A footer text node's source, as the label recorder reports it: the path of
// elements below the module and the DOM child indices down to the text node.
const footer = (render, path, order) => ({ kind: 'text', module: 'Footer', render, subcard: null, path, order: [0, 15, 1, ...order] });

describe('regionKey for the footer', () => {
    test('names the parts of an M15 footer with the rarity first', () => {
        assert.equal(regionKey(footer('renderInfo', ['div.row', 'div'], [0, 1, 0])), 'Footer:renderInfo/rarity');
        assert.equal(regionKey(footer('renderInfo', ['div.row', 'div'], [0, 3, 0])), 'Footer:renderInfo/number');
        assert.equal(regionKey(footer('renderInfo', ['div.row', 'div'], [2, 1, 0])), 'Footer:renderInfo/setLanguage');
    });

    test('names the parts of an M15 footer with the rarity after the number', () => {
        assert.equal(regionKey(footer('renderInfo', ['div.column', 'div'], [0, 1, 0])), 'Footer:renderInfo/number');
        assert.equal(regionKey(footer('renderInfo', ['div.column', 'div'], [0, 3, 0])), 'Footer:renderInfo/setLanguage');
        assert.equal(regionKey(footer('renderInfo', ['div.column', 'div'], [2, 1, 0])), 'Footer:renderInfo/rarity');
    });

    test('names credits, footnotes and legal lines by class', () => {
        const credit = kind => footer('renderInfo', ['div.row', 'div.credits', `div.credit.credit-${kind}`, 'div.credit-name'], [2, 3, 1, 3, 0]);
        assert.equal(regionKey(credit('illustrator')), 'Footer:renderInfo/illustrator');
        assert.equal(regionKey(credit('designer')), 'Footer:renderInfo/designer');
        assert.equal(regionKey(footer('renderLegal', ['div.footnote'], [0, 0])), 'Footer:renderLegal/footnote');
        assert.equal(regionKey(footer('renderLegal', ['div'], [1, 0])), 'Footer:renderLegal/legal');
    });

    test('reads a Classic footer\'s text as the illustrator credit and the legal line', () => {
        assert.equal(regionKey(footer('renderInfo', [], [0])), 'Footer:renderInfo/illustrator');
        assert.equal(regionKey(footer('renderLegal', [], [0])), 'Footer:renderLegal/legal');
    });
});
