// Converter tests, on hand-written EggHub cards shaped like the ones seen in
// the data. Symbols are validated with Card Magician's own mana-scribe, so a
// Card Magician checkout is needed (CARD_MAGICIAN_ROOT, default ~/git/card-magician).
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import M15Converter from './m15.js';
import SymbolNormalizer, { loadManaScribe } from './symbols.js';

const CARD_MAGICIAN_ROOT = process.env.CARD_MAGICIAN_ROOT
    ?? path.join(os.homedir(), 'git/card-magician');

let converter;

before(async () => {
    converter = new M15Converter(new SymbolNormalizer(await loadManaScribe(CARD_MAGICIAN_ROOT)));
});

function convert(card) {
    return converter.convert({ rarity: 'common', set: 'TST', ...card }, { seed: 0 });
}

function front(card) {
    const result = convert(card);
    assert.equal(result.rejected, undefined, `rejected: ${result.rejected}`);
    return result.card.front;
}

describe('main', () => {
    test('shows P/T only when the card has it', () => {
        const creature = front({
            shape: 'normal', card_name: 'Bear', cost: '{1}{G}', type: 'Creature — Bear', pt: '2/2'
        });
        assert.deepEqual([creature.power, creature.toughness, creature.showPT], ['2', '2', true]);
        const spell = front({ shape: 'normal', card_name: 'Shock', cost: '{R}', type: 'Instant' });
        assert.equal(spell.showPT, undefined);
    });

    test('rejects colorless spells (Card Magician clear frame bug) but not artifacts', () => {
        const spell = convert({ shape: 'normal', card_name: 'Void', cost: '{5}', type: 'Sorcery' });
        assert.equal(spell.rejected, 'colorless-spell');
        const artifact = convert({ shape: 'normal', card_name: 'Rock', cost: '{2}', type: 'Artifact' });
        assert.equal(artifact.rejected, undefined);
    });
});

describe('walker', () => {
    test('rewrites bracketed loyalty costs', () => {
        const walker = front({
            shape: 'planeswalker', card_name: 'Ajani', cost: '{2}{W}', type: 'Planeswalker — Ajani',
            loyalty: '4', special_text: 'Static ability.\n[+1]: Gain 1 life.\n[0]: Draw.\n[-3]: Exile it.\n[-X]: Pay X.'
        });
        assert.equal(walker.template, 'magic/M15/Walker');
        assert.equal(walker.rulesText, 'Static ability.\n+1: Gain 1 life.\n0: Draw.\n−3: Exile it.\n−X: Pay X.');
        assert.equal(walker.loyalty, '4');
    });
});

describe('saga', () => {
    const reminder = '[i](As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)[/i]';

    test('numbers one chapter per line and drops the lore reminder', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: `${reminder}\nDraw a card.\n[i]Raid[/i] — Scry 2.\nGain 3 life.`
        });
        assert.equal(saga.rulesText, 'I — Draw a card.\nII — Raid — Scry 2.\nIII — Gain 3 life.');
    });

    test('rejects a chapter count that contradicts the reminder', () => {
        const saga = convert({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: `${reminder}\nDraw a card.\nGain 3 life.`
        });
        assert.equal(saga.rejected, 'saga-chapters');
    });

    test('keeps chapter numbers that are already there', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: 'I, II — Draw a card.\nIII — Gain 3 life.'
        });
        assert.equal(saga.rulesText, 'I, II — Draw a card.\nIII — Gain 3 life.');
    });

    test('uses the creature saga template for creatures', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment Creature — Saga Spirit',
            pt: '3/3', special_text: 'Draw a card.\nScry 2.\nGain 3 life.'
        });
        assert.equal(saga.template, 'magic/M15/SagaCreature');
        assert.equal(saga.showPT, true);
    });
});

describe('class', () => {
    test('writes level headers as "cost: Level N" and drops the reminder', () => {
        const card = front({
            shape: 'class', card_name: 'Wizard Class', cost: '{U}', type: 'Enchantment — Class',
            special_text: '[i](Gain the next level as a sorcery to add its ability.)[/i]\n'
                + 'You have no maximum hand size.\n{2}{U} Level 2\nDraw two cards.\n{4}{U}: Level 3\nScry 1.'
        });
        assert.equal(card.template, 'magic/M15/Class');
        assert.equal(card.rulesText,
            'You have no maximum hand size.\n{2}{U}: Level 2\nDraw two cards.\n{4}{U}: Level 3\nScry 1.');
    });

    test('rejects class-shaped designs that are not Classes', () => {
        const card = convert({
            shape: 'class', card_name: 'Siege', cost: '{2}{R}', type: 'Battle — Siege', special_text: 'Text.'
        });
        assert.equal(card.rejected, 'class-type');
    });
});

describe('leveler', () => {
    test('converts bracketed levels to Card Magician leveler text', () => {
        const card = front({
            shape: 'leveler', card_name: 'Student', cost: '{W}', type: 'Creature — Human',
            special_text: 'Level up {2} [1/1]\n[level 1-3] Flying [2/2]\n[level 4+] [4/4]'
        });
        assert.equal(card.rulesText, 'Level up {2}\nLEVEL 1-3\n2/2\nFlying\nLEVEL 4+\n4/4');
        assert.deepEqual([card.power, card.toughness], ['1', '1']);
    });

    test('rejects single-number levels, which Card Magician cannot express', () => {
        const card = convert({
            shape: 'leveler', card_name: 'Student', cost: '{W}', type: 'Creature — Human',
            special_text: 'Flying [1/1]\n[level 5] Lifelink [2/2]'
        });
        assert.equal(card.rejected, 'leveler-single-level');
    });
});

describe('token', () => {
    test('adds Token to the type line and colors the frame from the design', () => {
        const token = front({ shape: 'token', card_name: 'Beast', type: 'Creature — Beast', color: 'G', pt: '3/3' });
        assert.equal(token.template, 'magic/M15/Token');
        assert.equal(token.superType, 'Token Creature');
        assert.deepEqual(token.colorOverride, ['g']);
        assert.equal(token.manaCost, undefined);
    });
});

describe('double-faced', () => {
    test('builds both faces with face symbols and back face colors', () => {
        const result = convert({
            shape: 'transform double faced',
            card_name: 'Day Face', cost: '{1}{G}', type: 'Creature — Wolf', pt: '2/2',
            card_name2: 'Night Face', type2: 'Creature — Werewolf', color2: 'G', pt2: '4/4'
        });
        assert.equal(result.layout, 'double-faced');
        assert.deepEqual(result.artSlots, ['front.artImage', 'back.artImage']);
        const { front: day, back: night } = result.card;
        assert.deepEqual([day.faceSymbol, night.faceSymbol], ['day', 'night']);
        assert.deepEqual(night.colorOverride, ['g']);
        assert.equal(day.colorOverride, undefined);
    });

    test('rejects planeswalker faces (Card Magician face symbol bug)', () => {
        const result = convert({
            shape: 'transform double faced',
            card_name: 'Mage', cost: '{1}{R}', type: 'Legendary Creature — Human', pt: '1/1',
            card_name2: 'Mage, Unbound', type2: 'Legendary Planeswalker — Mage', loyalty2: '3',
            special_text2: '[+1]: Draw a card.'
        });
        assert.equal(result.rejected, 'walker-face-symbol');
    });
});

describe('split', () => {
    test('puts the first half at the bottom of the upright card', () => {
        const card = front({
            shape: 'fuse split', card_name: 'Fire', cost: '{1}{R}', type: 'Instant', rules_text: 'Burn.',
            card_name2: 'Ice', cost2: '{1}{U}', type2: 'Instant', rules_text2: 'Tap.'
        });
        assert.equal(card.template, 'magic/M15/Split');
        assert.deepEqual([card.top.name, card.bottom.name], ['Ice', 'Fire']);
    });

    test('uses the Room template for rooms', () => {
        const card = front({
            shape: 'fuse split', card_name: 'Gallery', cost: '{2}{U}', type: 'Enchantment — Room',
            rules_text: 'Draw.', card_name2: 'Workshop', cost2: '{1}{R}', type2: 'Enchantment — Room',
            rules_text2: 'Loot.', rules_text3: 'Shared text.'
        });
        assert.equal(card.template, 'magic/M15/Room');
        assert.equal(card.top.subType, undefined);
        assert.equal(card.bottom.subType, 'Room');
        assert.equal(card.roomText, 'Shared text.');
    });
});
