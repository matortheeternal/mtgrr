import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { labelLines } from './lines.js';

const RULES = { kind: 'text', module: 'Text', render: null, subcard: null, path: ['auto-fit-text.text', 'div.rules-text', 'p'], order: [0] };
const SYMBOL = { ...RULES, path: [...RULES.path, 'span.symbol-block', 'abbr.sym'] };
const MATRIX = [2, 0, 0, 2, 0, 0];

// Lays out text left to right at 10px per character; ' ' leaves a space-sized
// gap (2.4px at 10px, 0.24 em) and paints a space glyph at the line start, as
// Card Magician sometimes does.
function label(runs, { baseline = 100, size = 10 } = {}) {
    const result = { sources: [RULES, SYMBOL], glyphs: [], images: [] };
    let x = 30;
    for (const run of runs) {
        if (run.symbol) {
            result.images.push({ src: `symbols/flat/${run.symbol}.png`, args: [x + 0.6, baseline - 9, 9, 9], matrix: MATRIX, source: 1 });
            x += 10.2;
            continue;
        }
        for (const character of run) {
            if (character === ' ') {
                result.glyphs.push({ text: ' ', x: 30, y: baseline, advance: 2.4, font: `${size}px MPlantin`, matrix: MATRIX, source: 0 });
                x += 2.4;
                continue;
            }
            result.glyphs.push({ text: character, x, y: baseline, advance: 6, font: `${size}px MPlantin`, matrix: MATRIX, source: 0 });
            x += 6;
        }
    }
    return result;
}

describe('labelLines', () => {
    test('reads spaces from gaps, not from where space glyphs were painted', () => {
        const [line] = labelLines(label(['Tap it, ', { symbol: 'tap/t' }, ': go']));
        assert.equal(line.text, 'Tap it, {T}: go');
        assert.equal(line.region, 'Text/rules');
        assert.equal(line.symbols, 1);
        assert.deepEqual(line.box, [30, 90, 30 + 6 * 9 + 2.4 * 3 + 10.2, 103.5]);
    });

    test('splits text on one baseline that is more than an em apart', () => {
        const result = label(['+1:']);
        for (const glyph of label(['Draw.']).glyphs) result.glyphs.push({ ...glyph, x: glyph.x + 60 });
        assert.deepEqual(labelLines(result).map(line => line.text), ['+1:', 'Draw.']);
    });

    test('keeps a loyalty-cost badge apart from the ability text on its baseline', () => {
        const result = label(['Draw.']);
        result.sources.push({ ...RULES, path: ['auto-fit-text.text', 'div.rules-text', 'div.walker-ability',
            'div.walker-ability-cost', 'div.walker-ability-plus.cost'] });
        result.glyphs.push(...label(['+1'], { size: 12 }).glyphs.map(glyph => ({ ...glyph, x: glyph.x - 14, source: 2 })));
        const lines = labelLines(result);
        assert.deepEqual(lines.map(line => [line.text, line.part, line.fontSize]),
            [['+1', 'loyaltyCost', 12], ['Draw.', undefined, 10]]);
    });

    test('keeps lines on different baselines apart', () => {
        const result = label(['First']);
        result.glyphs.push(...label(['Second'], { baseline: 115 }).glyphs);
        assert.deepEqual(labelLines(result).map(line => line.text), ['First', 'Second']);
    });
});

test('drops characters that leave no mark', () => {
    const result = label(['Sun ']);
    result.glyphs.push({ ...result.glyphs[0], text: '☉\ufe0f', x: 50.4 }, { ...result.glyphs[0], text: '\u200d', x: 56.4, advance: 0 });
    assert.equal(labelLines(result)[0].text, 'Sun ☉');
});

describe('script scope', () => {
    test('marks cards in non-Latin scripts but not stray symbols', async () => {
        const { anyNonLatin } = await import('../../designs/script.js');
        assert.equal(anyNonLatin({ rulesText: '抓一张牌' }), true);
        assert.equal(anyNonLatin({ name: 'Savathûn, Æther µ Ω 👁 {G/W}' }), false);
    });
});

describe('labelLines in the image', () => {
    test('drops lines outside the exported image, such as the hidden half of a meld back face', () => {
        const result = label(['Inside']);
        result.image = { width: 750, height: 1046 };
        assert.deepEqual(labelLines(result).map(line => line.text), ['Inside']);
        const shifted = { ...result, glyphs: result.glyphs.map(glyph => ({ ...glyph, matrix: [2, 0, 0, 2, -400, 0] })) };
        assert.deepEqual(labelLines(shifted), []);
    });

    test('drops a line running past the edge', () => {
        const result = label(['A long credit running off the edge']);
        result.image = { width: 200, height: 1046 };
        assert.deepEqual(labelLines(result), []);
    });
});
