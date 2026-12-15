import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSymbol } from './normalize.js';

describe('normalizeSymbol', () => {
    test('outlines a Scryfall symbol with a stroke 3/64 of its height, inside the viewBox', () => {
        const svg = normalizeSymbol('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 512"><path d="M0 0h10v10z"/></svg>');
        assert.equal(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 1048 536">'
            + '<g fill="#000000" stroke="#ffffff" stroke-width="24" stroke-linejoin="round">'
            + '<path d="M0 0h10v10z"/></g></svg>\n');
    });

    test('drops potrace boilerplate and its stroke="none"', () => {
        const svg = normalizeSymbol(`<?xml version="1.0" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 20010904//EN" "http://www.w3.org/TR/2001/REC-SVG-20010904/DTD/svg10.dtd">
<svg version="1.0" xmlns="http://www.w3.org/2000/svg" width="512pt" height="512pt" viewBox="0 0 512 512">
<metadata>Created by potrace</metadata>
<g transform="translate(0,512) scale(1,-1)" fill="#000000" stroke="none"><path d="M1 1h5v5z"/></g>
</svg>`);
        assert.doesNotMatch(svg, /stroke="none"|metadata|DOCTYPE|<\?xml/);
        assert.match(svg, /stroke-width="24"/);
        assert.match(svg, /<g transform="translate\(0,512\) scale\(1,-1\)" fill="#000000"><path/);
    });

    test('keeps Set Icon Editor symbols but brings their outline to the current width', () => {
        const source = width => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
            + '<metadata id="set-icon-editor">{}</metadata>'
            + `<g id="Rendered geometry" fill="#000000" stroke="#ffffff" stroke-width="${width}">`
            + '<path d="M1 1h5v5z"/></g></svg>';
        assert.equal(normalizeSymbol(source(8)), source(24));
    });

    test('rejects a symbol without a viewBox', () => {
        assert.throws(() => normalizeSymbol('<svg><path d="M0 0"/></svg>'), /no viewBox/);
    });
});
