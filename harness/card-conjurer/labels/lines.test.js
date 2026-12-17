import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cardLines, symbolToken } from './lines.js';

// Marks as app/tracker.js records them: words drawn with fillText, and mana
// symbol images, each with the matrix that takes it to canvas pixels.
function word(source, text, x, baseline, { px = 100, font = 'mplantin', width = text.length * 50 } = {}) {
    return { kind: 'text', text, source, font: `${px}px ${font}`, width, baseline: 'alphabetic', matrix: [1, 0, 0, 1, x, baseline] };
}

function image(source, name, x, top, size = 80) {
    return { kind: 'image', src: `http://127.0.0.1:1/img/manaSymbols/${name}`, source, matrix: [size, 0, 0, size, x, top] };
}

describe('symbolToken', () => {
    test('reads Card Conjurer symbol file names as symbol notation', () => {
        const cases = {
            2: '{2}', 15: '{15}', w: '{W}', c: '{C}', s: '{S}', e: '{E}', x: '{X}', t: '{T}', untap: '{Q}',
            gw: '{G/W}', wb: '{W/B}', bg: '{B/G}', rw: '{R/W}', '2u': '{2/U}', bp: '{H/B}', cr: '{C/R}'
        };
        for (const [name, token] of Object.entries(cases)) assert.equal(symbolToken(String(name)), token, name);
    });

    test('marks symbols it has no notation for', () => {
        assert.equal(symbolToken('chaos'), '{?chaos}');
    });
});

describe('cardLines', () => {
    test('joins words on a baseline into a line, with spaces where the gaps are', () => {
        const lines = cardLines([word('rules', 'Draw', 100, 400), word('rules', 'a', 330, 400), word('rules', 'card.', 410, 400)]);
        assert.deepEqual(lines.map(line => [line.region, line.text]), [['Text/rules', 'Draw a card.']]);
        assert.equal(lines[0].fontSize, 100);
        assert.deepEqual(lines[0].matrix, [1, 0, 0, 1, 0, 0]);
    });

    test('reads the swash forms Card Conjurer draws at the end of a word in Beleren as plain letters', () => {
        const lines = cardLines([word('title', 'Begi', 100, 200, { font: 'belerenb' })]);
        assert.equal(lines[0].text, 'Begin');
    });

    test('puts inline symbols into their line and a mana cost on its own line', () => {
        const lines = cardLines([
            image('mana', '2.svg', 1600, 160), image('mana', 'gw.svg', 1690, 160),
            image('rules', 't.svg', 100, 330), word('rules', ':', 182, 400, { width: 20 }), word('rules', 'Draw.', 230, 400)
        ]);
        assert.deepEqual(lines.map(line => [line.region, line.text]), [['Cost', '{2}{G/W}'], ['Text/rules', '{T}: Draw.']]);
    });

    test('takes the rules text below the flavor bar as flavor text', () => {
        const lines = cardLines([
            word('rules', 'Flying', 100, 400), image('rules', 'bar.png', 100, 480, 10),
            word('rules', 'Wings.', 100, 600)
        ]);
        assert.deepEqual(lines.map(line => [line.region, line.text]), [['Text/flavor', 'Wings.'], ['Text/rules', 'Flying']]);
    });

    test('marks a line the set symbol hides part of, but not one that ends before it', () => {
        const symbol = { kind: 'cover', source: 'setSymbol', box: [700, 1590, 850, 1700] };
        const lines = cardLines([
            word('type', 'Creature', 170, 1680, { font: 'belerenb', width: 400 }),
            word('type', 'Warrior', 600, 1680, { font: 'belerenb', width: 160 }),
            word('rules', 'Flying', 170, 1900),
            symbol
        ]);
        assert.deepEqual(lines.map(line => [line.text, Boolean(line.covered)]), [['Flying', false], ['Creature Warrior', true]]);
        const clear = cardLines([word('type', 'Creature', 170, 1680, { font: 'belerenb', width: 400 }), symbol]);
        assert.equal(clear[0].covered, undefined);
    });

    test('ignores the rounding noise in an upright matrix, and the boxes it does not read', () => {
        const noisy = { ...word('type', 'Instant', 100, 1700), matrix: [1, -1e-14, 1e-14, 1, 100, 1700] };
        const lines = cardLines([noisy, word('artist', 'Someone', 100, 2700)]);
        assert.deepEqual(lines.map(line => [line.region, line.text]), [['Type', 'Instant']]);
    });
});
