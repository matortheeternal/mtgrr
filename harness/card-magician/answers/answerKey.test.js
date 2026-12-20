// Answer-key tests on hand-built labels: each region's text is laid out as
// glyphs and symbol images the way the label recorder reports them.
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { answerKey } from './answerKey.js';
import { loadManaScribe } from '../../designs/symbols.js';
import { symbolFromAsset, symbolFromImage } from '../labels/symbols.js';

const CARD_MAGICIAN_ROOT = process.env.CARD_MAGICIAN_ROOT
    ?? path.join(os.homedir(), 'git/card-magician');

let manaScribe;

before(async () => {
    manaScribe = await loadManaScribe(CARD_MAGICIAN_ROOT);
});

const REGION_SOURCES = {
    Name: { module: 'Name', path: ['auto-fit-line'] },
    Cost: { module: 'Cost', path: ['abbr.sym'] },
    Type: { module: 'Type', path: ['auto-fit-line'] },
    'Text/rules': { module: 'Text', path: ['auto-fit-text.text', 'div.rules-text', 'p'] },
    'Text/flavor': { module: 'Text', path: ['auto-fit-text.text', 'div.flavor-text', 'p'] },
    'SagaText/rules': { module: 'SagaText', path: ['auto-fit-text.text', 'div.rules-text', 'div.saga-chapter', 'div.chapter-content', 'p'] },
    'SagaText:renderPreText/pre': { module: 'SagaText', render: 'renderPreText', path: ['auto-fit-text', 'div.pre-text', 'p'] },
    'SagaText:renderPostText/post': { module: 'SagaText', render: 'renderPostText', path: ['auto-fit-text', 'div.post-text', 'p'] },
    'PT:renderPT': { module: 'PT', render: 'renderPT', path: ['div.pt-text', 'span'] },
    Loyalty: { module: 'Loyalty', path: ['div.loyalty-text', 'div'] }
};

const SYMBOL_ASSETS = { '{1}': 'num/1', '{2}': 'num/2', '{G}': 'single/g', '{W}': 'single/w' };

/**
 * Builds a label. Each region is a list of blocks (paragraphs); a block is a
 * list of runs: a string of glyphs, {symbol: '{G}'}, or {chapter: 'II'}.
 */
function label({ template = 'magic/M15/Main', faceKey = 'front', regions = {}, rarity = 'common', watermark = false }) {
    const result = {
        card: { baseName: 'Card', faceKey, template },
        image: { file: 'Card.jpg' },
        sources: [], glyphs: [], images: [], whitespace: []
    };
    const addSource = (base, order, extraPath = []) => {
        result.sources.push({
            kind: 'text', render: null, subcard: null, ...base, path: [...base.path, ...extraPath], order
        });
        return result.sources.length - 1;
    };
    Object.entries(regions).forEach(([region, blocks], regionIndex) => {
        const base = REGION_SOURCES[region];
        blocks.forEach((runs, blockIndex) => {
            [runs].flat().forEach((run, runIndex) => {
                const order = [regionIndex, blockIndex, runIndex];
                if (typeof run === 'string') {
                    const source = addSource(base, order);
                    [...run].forEach((text, grapheme) => result.glyphs.push({ source, grapheme, text }));
                } else if (run.symbol) {
                    const source = addSource(base, order, region === 'Cost' ? [] : ['span.symbol-block', 'abbr.sym']);
                    result.images.push({ source, src: `symbols/tall/${SYMBOL_ASSETS[run.symbol]}.png` });
                } else {
                    // Chapter icons sit beside the chapter's paragraph, outside it.
                    const source = addSource({ ...base, path: base.path.slice(0, 4) }, [regionIndex, blockIndex, -1], [`div.chapter-icon-${run.chapter}`]);
                    result.images.push({ source, src: `SagaText/assets/chapters/${run.chapter}.png` });
                }
            });
        });
    });
    if (rarity) {
        const source = addSource({ module: 'Rarity', path: [`svg.set-icon.rarity-${rarity}`] }, [99]);
        result.images.push({ source, src: 'blob' });
    }
    if (watermark) {
        const source = addSource({ module: 'Watermark', path: ['img'] }, [98]);
        result.images.push({ source, src: 'blob' });
    }
    return result;
}

const BEAR = {
    front: {
        template: 'magic/M15/Main', name: 'Bear', manaCost: { symbols: '1G' },
        superType: 'Creature', subType: 'Bear', rulesText: 'Trample', flavorText: '"Grr."',
        power: '2', toughness: '2', showPT: true, rarity: 'common'
    }
};

const BEAR_REGIONS = {
    Name: ['Bear'],
    Cost: [[{ symbol: '{1}' }, { symbol: '{G}' }]],
    Type: ['Creature — Bear'],
    'Text/rules': ['Trample'],
    'Text/flavor': ['“Grr.”'],
    'PT:renderPT': ['2/2']
};

function keyFor(card, labelOptions, layout = 'main') {
    return answerKey({ label: label(labelOptions), card, design: { id: 'd', layout }, manaScribe });
}

describe('answerKey', () => {
    test('lists every primary field and passes when the drawn text agrees', () => {
        const key = keyFor(BEAR, { regions: BEAR_REGIONS });
        assert.deepEqual(key.fields, {
            name: 'Bear', manaCost: '{1}{G}', typeLine: 'Creature — Bear', rulesText: 'Trample',
            flavorText: '"Grr."', power: '2', toughness: '2', loyalty: null, defense: null,
            preText: null, postText: null, colorIndicator: null, rarity: 'common', raritySymbol: 'common', watermark: null
        });
        assert.deepEqual(key.check, { ok: true, mismatches: [] });
    });

    test('keys a drawn watermark, and flags one the card has but the image lacks', () => {
        const card = { front: { ...BEAR.front, watermark: 'ravnica/wg' } };
        const drawn = keyFor(card, { regions: BEAR_REGIONS, watermark: true });
        assert.equal(drawn.fields.watermark, 'ravnica/wg');
        assert.equal(drawn.check.ok, true);
        const missing = keyFor(card, { regions: BEAR_REGIONS });
        assert.equal(missing.fields.watermark, null);
        assert.deepEqual(missing.check.mismatches.map(mismatch => mismatch.field), ['watermark']);
    });

    test('flags text drawn differently from the card data', () => {
        const key = keyFor(BEAR, { regions: { ...BEAR_REGIONS, Name: ['Bare'] } });
        assert.deepEqual(key.check.mismatches, [{ field: 'name', expected: 'Bear', visible: 'Bare' }]);
    });

    test('flags a field the card has but the image does not show', () => {
        const { 'PT:renderPT': pt, ...regions } = BEAR_REGIONS;
        const key = keyFor(BEAR, { regions });
        assert.deepEqual(key.check.mismatches.map(mismatch => mismatch.field), ['pt']);
    });

    test('keys the card\'s rarity, and checks the set symbol drawn for it', () => {
        const key = keyFor(BEAR, { regions: BEAR_REGIONS, rarity: 'rare' });
        assert.deepEqual([key.fields.rarity, key.fields.raritySymbol], ['common', 'rare']);
        assert.deepEqual(key.check.mismatches, [{ field: 'raritySymbol', expected: 'common', visible: 'rare' }]);
        const token = { front: { ...BEAR.front, rarity: 'token' } };
        const tokenKey = keyFor(token, { regions: BEAR_REGIONS, rarity: 'common' });
        assert.deepEqual([tokenKey.fields.rarity, tokenKey.fields.raritySymbol], ['token', 'common']);
        assert.equal(tokenKey.check.ok, true);
    });

    test('takes a name printed in capitals as printed', () => {
        const key = keyFor(BEAR, { regions: { ...BEAR_REGIONS, Name: ['BEAR'] } });
        assert.equal(key.fields.name, 'BEAR');
        assert.equal(key.check.ok, true);
    });

    test('takes an archetype card\'s bold keywords as printed, in capitals', () => {
        const card = { front: { template: 'magic/M20/Archetypes', name: 'Archetypes', rulesText: '*Connive* Discard\nGo wide', rarity: 'ad' } };
        const key = keyFor(card, { template: 'magic/M20/Archetypes', rarity: null,
            regions: { Name: ['ARCHETYPES'], 'Text/rules': ['CONNIVE Discard', 'Go wide'] } });
        assert.equal(key.fields.rulesText, 'CONNIVE Discard\nGo wide');
        assert.equal(key.check.ok, true);
    });

    test('drops Card Magician emphasis markup from the key', () => {
        const card = { front: { ...BEAR.front, rulesText: '_Void_ — Draw a card.' } };
        const key = keyFor(card, { regions: { ...BEAR_REGIONS, 'Text/rules': ['Void — Draw a card.'] } });
        assert.equal(key.fields.rulesText, 'Void — Draw a card.');
        assert.equal(key.check.ok, true);
    });

    test('matches loyalty abilities drawn with the cost in a badge', () => {
        const card = {
            front: {
                template: 'magic/M15/Walker', name: 'Ajani', manaCost: { symbols: '2W' },
                superType: 'Legendary Planeswalker', subType: 'Ajani',
                rulesText: '+1: Gain 1 life.\n−2: Draw a card.', loyalty: '4', rarity: 'mythic'
            }
        };
        const key = keyFor(card, {
            template: 'magic/M15/Walker', rarity: 'mythic',
            regions: {
                Name: ['Ajani'], Cost: [[{ symbol: '{2}' }, { symbol: '{W}' }]],
                Type: ['Legendary Planeswalker — Ajani'],
                'Text/rules': ['+1:', 'Gain 1 life.', '−2:', 'Draw a card.'],
                Loyalty: ['4']
            }
        }, 'walker');
        assert.equal(key.fields.loyalty, '4');
        assert.deepEqual(key.check, { ok: true, mismatches: [] });
    });

    test('matches saga chapters drawn as icons', () => {
        const card = {
            front: {
                template: 'magic/M15/Saga', name: 'Tale', manaCost: { symbols: '1G' },
                superType: 'Enchantment', subType: 'Saga',
                rulesText: 'I, II — Draw a card.\nIII — Scry 2.', rarity: 'common'
            }
        };
        const key = keyFor(card, {
            template: 'magic/M15/Saga',
            regions: {
                Name: ['Tale'], Cost: [[{ symbol: '{1}' }, { symbol: '{G}' }]],
                Type: ['Enchantment — Saga'],
                'SagaText/rules': [[{ chapter: 'I' }, { chapter: 'II' }, 'Draw a card.'], [{ chapter: 'III' }, 'Scry 2.']]
            }
        }, 'saga');
        assert.equal(key.fields.rulesText, 'I, II — Draw a card.\nIII — Scry 2.');
        assert.deepEqual(key.check, { ok: true, mismatches: [] });
    });

    describe('saga reminders and post text', () => {
        const DEFAULT_REMINDER = '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after II.)';
        const tale = extra => ({
            front: {
                template: 'magic/M15/Saga', name: 'Tale', manaCost: { symbols: '1G' },
                superType: 'Enchantment', subType: 'Saga',
                rulesText: 'I — Draw a card.\nII — Scry 2.', rarity: 'common', ...extra
            }
        });
        const regions = (pre, extra = {}) => ({
            Name: ['Tale'], Cost: [[{ symbol: '{1}' }, { symbol: '{G}' }]],
            'SagaText:renderPreText/pre': [pre],
            Type: ['Enchantment — Saga'],
            'SagaText/rules': [[{ chapter: 'I' }, 'Draw a card.'], [{ chapter: 'II' }, 'Scry 2.']],
            ...extra
        });

        test("leaves Card Magician's own reminder out of the fields", () => {
            const key = keyFor(tale(), { template: 'magic/M15/Saga', regions: regions(DEFAULT_REMINDER) }, 'saga');
            assert.equal(key.fields.preText, null);
            assert.deepEqual(key.autoText, { 'SagaText:renderPreText/pre': DEFAULT_REMINDER });
            assert.deepEqual(key.check, { ok: true, mismatches: [] });
        });

        test("keeps the card's own reminder as preText", () => {
            const pre = '(Add a quest counter as this enters.)';
            const key = keyFor(tale({ preText: pre }), { template: 'magic/M15/Saga', regions: regions(pre) }, 'saga');
            assert.equal(key.fields.preText, pre);
            assert.equal(key.autoText, undefined);
            assert.deepEqual(key.check, { ok: true, mismatches: [] });
        });

        test('flags a preText that was not drawn', () => {
            const key = keyFor(tale({ preText: 'Read ahead' }), { template: 'magic/M15/Saga', regions: regions(DEFAULT_REMINDER) }, 'saga');
            assert.equal(key.check.ok, false);
            assert.equal(key.check.mismatches[0].field, 'preText');
        });

        test("checks a saga creature's postText", () => {
            const card = tale({ template: 'magic/M15/SagaCreature', postText: 'Flying' });
            const key = keyFor(card, {
                template: 'magic/M15/SagaCreature',
                regions: regions(DEFAULT_REMINDER, { 'SagaText:renderPostText/post': ['Flying'] })
            }, 'saga');
            assert.equal(key.fields.postText, 'Flying');
            assert.equal(key.fields.rulesText, 'I — Draw a card.\nII — Scry 2.');
            assert.deepEqual(key.check, { ok: true, mismatches: [] });
        });
    });

    test('expects the default common symbol on cards without a rarity', () => {
        const card = { front: { ...BEAR.front, rarity: undefined } };
        assert.equal(keyFor(card, { regions: BEAR_REGIONS }).check.ok, true);
    });
});

describe('symbolFromImage', () => {
    test('reads inline SVG symbols by their viewBox', () => {
        assert.equal(symbolFromImage({ src: 'blob', svg: '0 0 279 300' }), '{E}');
        assert.equal(symbolFromImage({ src: 'blob', svg: '0 0 10 10' }), null);
        assert.equal(symbolFromImage({ src: 'blob' }), null);
        assert.equal(symbolFromImage({ src: 'extensions/games/magic/assets/symbols/flat/single/b.webp' }), '{B}');
    });
});

describe('symbolFromAsset', () => {
    test('writes hybrid symbols in color-wheel order', () => {
        assert.equal(symbolFromAsset('symbols/tall/hybrid2/wg.png'), '{G/W}');
        assert.equal(symbolFromAsset('symbols/tall/hybrid2/wu.png'), '{W/U}');
        assert.equal(symbolFromAsset('symbols/tall/hybrid2/wr.png'), '{R/W}');
        assert.equal(symbolFromAsset('symbols/tall/hybrid2/2w.png'), '{2/W}');
    });
});
