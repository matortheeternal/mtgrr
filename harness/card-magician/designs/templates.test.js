// Restyling tests. Like m15.test.js, they need a Card Magician checkout for
// its mana-scribe (CARD_MAGICIAN_ROOT, default ~/git/card-magician).
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import CardMagicianConverter, { TEMPLATES, parseTemplates } from './templates.js';
import SymbolNormalizer, { loadManaScribe } from '../../designs/symbols.js';

const CARD_MAGICIAN_ROOT = process.env.CARD_MAGICIAN_ROOT
    ?? path.join(os.homedir(), 'git/card-magician');

let symbols;

before(async () => {
    symbols = new SymbolNormalizer(await loadManaScribe(CARD_MAGICIAN_ROOT));
});

function convert(templates, card, seed = 0) {
    const converter = new CardMagicianConverter(symbols, parseTemplates(templates));
    return converter.convert({ rarity: 'common', set: 'TST', ...card }, { seed });
}

const BEAR = { shape: 'normal', card_name: 'Bear', cost: '{1}{G}', type: 'Creature — Bear', pt: '2/2' };
const SOLDIER = { shape: 'token', card_name: 'Soldier', type: 'Token Creature — Soldier', pt: '1/1', color: 'W' };
const FOREST = { shape: 'normal', card_name: 'Forest', type: 'Basic Land — Forest', rarity: 'basic', artist: 'J. Avon' };

describe('parseTemplates', () => {
    test('reads presets and names, with or without the game prefix', () => {
        assert.deepEqual(parseTemplates('classic'), TEMPLATES.filter(id => id.startsWith('magic/Classic/')));
        assert.deepEqual(parseTemplates('M20/Token,magic/M15/Land'), ['magic/M20/Token', 'magic/M15/Land']);
        assert.ok(parseTemplates('m15').includes('magic/M15/Land'));
        assert.throws(() => parseTemplates('M15/Nope'), /Unknown template/);
    });

    test('includes every template in its family preset', () => {
        assert.ok(parseTemplates('all').includes('magic/M20/Mechanic'));
        assert.deepEqual(parseTemplates('m20'), TEMPLATES.filter(id => id.startsWith('magic/M20/')));
        assert.deepEqual(parseTemplates('M20/Mechanic'), ['magic/M20/Mechanic']);
    });
});

describe('restyling', () => {
    test('keeps M15 designs as they were converted', () => {
        const result = convert('m15', BEAR);
        assert.equal(result.template, 'magic/M15/Main');
        assert.equal(result.card.front.setCode, 'TST');
    });

    test('drops fields a Classic card has no place for', () => {
        const result = convert('Classic/Main', BEAR);
        assert.equal(result.card.front.template, 'magic/Classic/Main');
        assert.equal(result.card.front.setCode, undefined);
        assert.equal(result.card.front.power, '2');
    });

    test('draws the Map frame only on land back faces of transforming cards', () => {
        const relic = {
            shape: 'transform double faced', card_name: 'Old Map', cost: '{1}', type: 'Artifact',
            rules_text: '{T}: Scry 1.', card_name2: 'Hidden Cove', type2: 'Legendary Land — Cave',
            rules_text2: '{T}: Add {C}.'
        };
        for (let seed = 0; seed < 6; seed++) {
            const map = convert('Spotlight/Map,M15/Main', relic, seed);
            assert.equal(map.template, 'magic/Spotlight/Map');
            assert.deepEqual([map.card.front.template, map.card.back.template], ['magic/M15/Main', 'magic/Spotlight/Map']);
            assert.equal(map.card.back.faceSymbol, 'night');
        }
        assert.equal(convert('M15/Main', relic).template, 'magic/M15/Main');
        assert.equal(convert('Spotlight/Map', relic).rejected, 'template-not-rendered');
        const creatureBack = { ...relic, type2: 'Creature — Pirate', pt2: '2/2' };
        assert.equal(convert('Spotlight/Map,M15/Main', creatureBack).template, 'magic/M15/Main');
        assert.equal(convert('Spotlight/Map', { ...FOREST, type: 'Land' }).rejected, 'template-not-rendered');
    });

    test('rejects designs that would lose text, and tries the next template', () => {
        const fused = {
            shape: 'fuse split', card_name: 'Fire', cost: '{1}{R}', type: 'Instant', rules_text: 'Burn.',
            card_name2: 'Ice', cost2: '{1}{U}', type2: 'Instant', rules_text2: 'Tap.', rules_text3: 'Fuse.'
        };
        assert.equal(convert('Classic/Split', fused).rejected, 'classic-split-fuse-text');
    });

    test('gives tokens the token rarity, in any token template', () => {
        for (const template of ['M15/Token', 'M20/Token', 'Classic/Token']) {
            const result = convert(template, SOLDIER);
            assert.equal(result.template, `magic/${template}`);
            assert.equal(result.card.front.rarity, 'token');
        }
    });

    test('draws textless lands in the land template, with the land rarity', () => {
        const forest = convert('M15/Land', FOREST).card.front;
        assert.deepEqual([forest.frame, forest.rarity, forest.rulesText], ['basic', 'land', undefined]);
        const snow = convert('M15/Land', { ...FOREST, type: 'Basic Snow Land — Forest' }).card.front;
        assert.equal(snow.frame, 'snow');
        assert.equal(convert('M15/Main', FOREST).card.front.rarity, 'land');
        assert.equal(convert('M15/Land', { ...FOREST, flavor_text: 'Green.' }).rejected, 'land-flavor-text');
    });

    test('moves a mechanic card\'s lead paragraph into a mechanic emblem\'s text, in sections on half', () => {
        const loan = { shape: 'token', card_name: 'Loan', type: '', rules_text: 'Track debt here.\nPay it back.' };
        const texts = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(seed => convert('M20/MechanicEmblem', loan, seed).card.front.rulesText));
        assert.deepEqual([...texts].sort(), ['Track debt here.\n\nPay it back.', 'Track debt here.\nPay it back.']);
        const front = convert('M20/MechanicEmblem', loan).card.front;
        assert.deepEqual([front.preText, front.rarity], ['', 'helper']);
        const list = { ...loan, rules_text: 'Rules:\n- One.\n- Two.' };
        for (const seed of [0, 1, 2, 3, 4, 5])
            assert.ok(!convert('M20/MechanicEmblem', list, seed).card.front.rulesText.includes('\n\n'));
        const captioned = { shape: 'token', card_name: 'Blessing', type: 'Reminder', rules_text: 'You have it.' };
        assert.equal(convert('M20/MechanicEmblem', captioned, 1).card.front.rulesText, 'You have it.');
    });

    test('renders double-faced designs only when both faces\' templates are rendered', () => {
        const dfc = {
            shape: 'transform double faced', card_name: 'Mage', cost: '{1}{R}', type: 'Creature — Human', pt: '1/1',
            card_name2: 'Mage, Unbound', type2: 'Legendary Planeswalker — Mage', loyalty2: '3',
            special_text2: '[+1]: Draw a card.', color2: 'R'
        };
        assert.equal(convert('M15/Main', dfc).rejected, 'template-not-rendered');
        assert.equal(convert('M15/Main,M15/Walker', dfc).template, 'magic/M15/Main');
    });

    test('splits designs between a run\'s templates by their seed', () => {
        const counts = {};
        for (let seed = 0; seed < 200; seed++) {
            const { template } = convert('M15/Token,M20/Token', SOLDIER, seed);
            counts[template] = (counts[template] ?? 0) + 1;
        }
        assert.ok(counts['magic/M15/Token'] > 70 && counts['magic/M20/Token'] > 70, JSON.stringify(counts));
        assert.equal(convert('M15/Token,M20/Token', SOLDIER, 5).template, convert('M15/Token,M20/Token', SOLDIER, 5).template);
    });

    test('shows art on three in four emblems', () => {
        const emblem = { shape: 'token', card_name: 'Rheila', type: 'Emblem — Rheila', rules_text: 'Draw.' };
        assert.deepEqual(convert('M20/Emblem', emblem, 1).artSlots, ['front.artImage']);
        assert.deepEqual(convert('M20/Emblem', emblem, 2).artSlots, ['front.artImage']);
        assert.deepEqual(convert('M20/Emblem', emblem, 4).artSlots, []);
    });

    test('centers short token text and gives long token text the tall box', () => {
        const short = convert('M15/Token', SOLDIER, 1).card.front;
        assert.equal(short.centerText, 'short');
        assert.equal(short.otherFrameOptions.tall, false);
        const long = { ...SOLDIER, rules_text: 'When this creature dies, target creature an opponent controls gets -X/-X until end of turn, where X is its power.', flavor_text: 'A long line of flavor text that runs past the edge of the token text box, twice over.' };
        assert.equal(convert('M20/Token', long, 1).card.front.otherFrameOptions.tall, true);
        assert.equal(convert('Classic/Token', long, 1).card.front.centerText, undefined);
    });
});
