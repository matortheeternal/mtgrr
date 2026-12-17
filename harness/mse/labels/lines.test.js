import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EM_PER_POINT, faceLines, symbolToken } from './lines.js';

// Lays out a field's text at 6 units per character from x 0, as MSE records
// it: positions in the field's own coordinates, with the field's offset in
// its matrix. Glyph indices count from `start` in the field's tagged text.
function glyphs(field, text, { start = 0, baseline = 12, size = 7.5, offset = [0, 0] } = {}) {
    return [...text].map((character, index) => ({
        field, text: character, index: start + index, x: index * 6, y: baseline, advance: 6, top: 0,
        size, font: 'MPlantin', bold: false, italic: false, matrix: [2, 0, 0, 2, 2 * offset[0], 2 * offset[1]]
    }));
}

describe('faceLines', () => {
    test('splits a text field into rules and flavor by where <i-flavor> is in its tagged text', () => {
        const tagged = 'Go.<sep><line>\n</line></sep><i-flavor>Hm.</i-flavor>';
        const flavorStart = tagged.indexOf('Hm.');
        const face = {
            fields: { text: tagged }, symbols: [],
            glyphs: [...glyphs('text', 'Go.'), ...glyphs('text', 'Hm.', { start: flavorStart, baseline: 30 })]
        };
        const lines = faceLines(face);
        assert.deepEqual(lines.map(line => [line.region, line.text]), [['Text/flavor', 'Hm.'], ['Text/rules', 'Go.']]);
        assert.equal(lines[0].fontSize, 7.5 * EM_PER_POINT);
    });

    test('joins a planeswalker cost badge and the colon MSE draws beside it into one line', () => {
        const face = {
            fields: {}, symbols: [],
            glyphs: [
                ...glyphs('loyalty_cost_1', '+1', { offset: [10, 100] }),
                ...glyphs('colon_1', ':', { offset: [26, 99], baseline: 12.5 }),
                ...glyphs('level_1_text', 'Draw.', { offset: [40, 100] })
            ]
        };
        const lines = faceLines(face);
        const cost = lines.find(line => line.part === 'loyaltyCost');
        assert.equal(cost.text, '+1 :');
        assert.deepEqual(cost.matrix, [2, 0, 0, 2, 0, 0]);
        assert.equal(cost.box[0], 10);
        assert.equal(lines.find(line => !line.part).text, 'Draw.');
    });

    test('reads spaces where MSE painted them, even the narrow one after a comma', () => {
        const name = glyphs('name', 'Ameret, Faith');
        // MSE narrows the space after a comma to 0.12 em, too little for the gap rule.
        const narrow = name.map((glyph, index) => index > 7 ? { ...glyph, x: glyph.x - 4.8 } : index === 7 ? { ...glyph, advance: 1.2 } : glyph);
        const tight = glyphs('name', 'ab', { offset: [0, 40] }).map((glyph, index) => ({ ...glyph, x: glyph.x + index * 2 }));
        const lines = faceLines({ fields: {}, symbols: [], glyphs: [...narrow, ...tight] });
        assert.deepEqual(lines.map(line => line.text), ['Ameret, Faith', 'ab']);
    });

    test('reads saga chapter badges on the card as numerals from the top, and drops those moved below it', () => {
        const badge = (field, top) => ({ field, value: 'chapter', box: [0, 0, 30, 34], matrix: [2, 0, 0, 2, 28, 2 * top] });
        const face = {
            height: 1046, fields: {}, symbols: [], glyphs: [],
            images: [badge('chapter_2', 281), badge('chapter_3', 600), badge('chapter_custom', 375),
                badge('chapter_1', 187), { ...badge('divider_1', 250), value: 'line' }]
        };
        const lines = faceLines(face);
        assert.deepEqual(lines.map(line => [line.region, line.text, line.box[1]]),
            [['Text/chapter', 'I', 187], ['Text/chapter', 'II', 281], ['Text/chapter', 'III', 375]]);
    });

    test('leaves out fields that are not read, such as the alias', () => {
        const face = { fields: {}, symbols: [], glyphs: glyphs('alias', 'Someone') };
        assert.deepEqual(faceLines(face), []);
    });

    test('reads the footer: the collector line as rarity and number, and the illustrator', () => {
        const face = {
            fields: {}, symbols: [],
            glyphs: [...glyphs('card_code', 'R 0116 ', { start: 8, baseline: 40 }), ...glyphs('illustrator', 'Ann', { baseline: 50 })]
        };
        const lines = faceLines(face).map(line => [line.region, line.text]);
        assert.deepEqual(lines.sort(), [
            ['Footer:renderInfo/illustrator', 'Ann'], ['Footer:renderInfo/number', '0116'], ['Footer:renderInfo/rarity', 'R']
        ]);
        const numberOnly = faceLines({ fields: {}, symbols: [], glyphs: glyphs('card_code', '0116/250') });
        assert.deepEqual(numberOnly.map(line => [line.region, line.text]), [['Footer:renderInfo/number', '0116/250']]);
    });
});

describe('symbolToken', () => {
    test('writes hybrids in the order Card Magician labels use', () => {
        assert.equal(symbolToken('G/W'), '{G/W}');
        assert.equal(symbolToken('W/U'), '{W/U}');
        assert.equal(symbolToken('2/W'), '{2/W}');
        assert.equal(symbolToken('T'), '{T}');
    });
});
