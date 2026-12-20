// Converter tests, on hand-written EggHub cards shaped like the ones seen in
// the data. Symbols are validated with Card Magician's own mana-scribe, so a
// Card Magician checkout is needed (CARD_MAGICIAN_ROOT, default ~/git/card-magician).
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import DesignConverter from './DesignConverter.js';
import SymbolNormalizer, { loadManaScribe } from './symbols.js';

const CARD_MAGICIAN_ROOT = process.env.CARD_MAGICIAN_ROOT
    ?? path.join(os.homedir(), 'git/card-magician');

let converter;

before(async () => {
    converter = new DesignConverter(new SymbolNormalizer(await loadManaScribe(CARD_MAGICIAN_ROOT)));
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

    test('rejects die-roll tables written in Card Magician\'s Station syntax', () => {
        const card = convert({
            shape: 'normal', card_name: 'Dice', cost: '{R}', type: 'Sorcery',
            rules_text: 'Roll a d6.\n1-5 | Shock.\n6+ | Draw.'
        });
        assert.equal(card.rejected, 'station-syntax');
    });

    test('accepts colorless spells', () => {
        const spell = front({ shape: 'normal', card_name: 'Void', cost: '{5}', type: 'Sorcery' });
        assert.equal(spell.manaCost.symbols, '5');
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

    test('drops flavor text, which the Walker template does not draw', () => {
        const walker = front({
            shape: 'planeswalker', card_name: 'Ajani', cost: '{2}{W}', type: 'Planeswalker — Ajani',
            loyalty: '4', special_text: '[+1]: Gain 1 life.', flavor_text: 'Pride.'
        });
        assert.equal(walker.flavorText, null);
    });

    test('uses the tall text box for five abilities or six paragraphs', () => {
        const walker = text => front({
            shape: 'planeswalker', card_name: 'Ajani', cost: '{2}{W}', type: 'Planeswalker — Ajani',
            loyalty: '4', special_text: text
        }).otherFrameOptions.tall;
        const abilities = count => Array.from({ length: count }, (_, i) => `[+${i}]: Gain ${i} life.`);
        assert.equal(walker(abilities(4).join('\n')), false);
        assert.equal(walker(['Vigilance', ...abilities(4)].join('\n')), false);
        assert.equal(walker(abilities(5).join('\n')), true);
        assert.equal(walker(['Vigilance', 'Lifelink', 'Reach', ...abilities(3)].join('\n')), true);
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

    test('leaves the standard reminder to Card Magician', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: `${reminder}\nI — Draw a card.\nII — Scry 2.\nIII — Gain 3 life.`
        });
        assert.equal(saga.preText, undefined);
    });

    test('keeps a reminder of its own as preText', () => {
        const saga = front({
            shape: 'saga', card_name: 'Quest', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: '[i](Add a quest counter as this enters. Sacrifice after 3.)[/i]\n'
                + 'I — Draw a card.\nII — Scry 2.\nIII — Gain 3 life.'
        });
        assert.equal(saga.preText, '(Add a quest counter as this enters. Sacrifice after 3.)');
        assert.equal(saga.rulesText, 'I — Draw a card.\nII — Scry 2.\nIII — Gain 3 life.');
    });

    test('keeps a standard reminder whose chapter count differs from the chapters', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: `${reminder}\nI, II, III — Draw a card.\nIV — Gain 3 life.`
        });
        assert.equal(saga.preText,
            '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)');
    });

    test('puts the text after "---" in postText', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment Creature — Saga Spirit',
            pt: '3/3', special_text: `${reminder}\nI — Draw a card.\nII — Scry 2.\nIII — Gain 3 life.\n---\nFlying`
        });
        assert.equal(saga.rulesText, 'I — Draw a card.\nII — Scry 2.\nIII — Gain 3 life.');
        assert.equal(saga.postText, 'Flying');
        assert.equal(saga.preText, undefined);
    });

    test('rejects text after "---" on a saga that is not a creature', () => {
        const saga = convert({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: 'I — Draw a card.\nII — Scry 2.\n---\nYou have no maximum hand size.'
        });
        assert.equal(saga.rejected, 'saga-post-text');
    });

    test('ignores a "---" with nothing after it', () => {
        const saga = front({
            shape: 'saga', card_name: 'Tale', cost: '{1}{B}', type: 'Enchantment — Saga',
            special_text: 'I — Draw a card.\nII — Scry 2.\n---'
        });
        assert.equal(saga.rulesText, 'I — Draw a card.\nII — Scry 2.');
        assert.equal(saga.postText, undefined);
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
        assert.equal(card.preText, undefined);
    });

    test('keeps a reminder of its own as preText', () => {
        const card = front({
            shape: 'class', card_name: 'Page Class', cost: '{U}', type: 'Enchantment — Class',
            special_text: '[i](Choose only one page as a sorcery to add its effects.)[/i]\n'
                + 'Draw a card.\n{2}{U}: Level 2\nScry 1.'
        });
        assert.equal(card.preText, '(Choose only one page as a sorcery to add its effects.)');
        assert.equal(card.rulesText, 'Draw a card.\n{2}{U}: Level 2\nScry 1.');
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

    test('reads level markers with stray spaces', () => {
        const card = front({
            shape: 'leveler', card_name: 'Student', cost: '{W}', type: 'Creature — Human',
            special_text: 'Level up {2} [1/1]\n[level 3-14 ] Trample [3/3]\n[Level 15 +] [5/5]'
        });
        assert.equal(card.rulesText, 'Level up {2}\nLEVEL 3-14\n3/3\nTrample\nLEVEL 15+\n5/5');
        const missing = convert({
            shape: 'leveler', card_name: 'Student', cost: '{W}', type: 'Creature — Human',
            special_text: 'Level up {2} [1/1]\n[level 3-14 ] Trample\n[level 15+] [5/5]'
        });
        assert.equal(missing.rejected, 'leveler-level-pt');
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
            card_name: 'Day Face', cost: '{1}{G}', type: 'Creature — Wolf', pt: '2/2', rules_text: 'Daybound',
            card_name2: 'Night Face', type2: 'Creature — Werewolf', color2: 'G', pt2: '4/4'
        });
        assert.equal(result.layout, 'double-faced');
        assert.deepEqual(result.artSlots, ['front.artImage', 'back.artImage']);
        const { front: day, back: night } = result.card;
        assert.deepEqual([day.faceSymbol, night.faceSymbol], ['day', 'night']);
        assert.deepEqual(night.colorOverride, ['g']);
        assert.equal(day.colorOverride, undefined);
    });

    test('gives each face its own name when both are named "Front // Back"', () => {
        const joined = 'Falconry // Skythrone Aviary';
        const result = convert({
            shape: 'modal double faced', card_name: joined, cost: '{1}{W}', type: 'Sorcery',
            card_name2: joined, type2: 'Land', color2: 'W'
        });
        assert.deepEqual([result.card.front.name, result.card.back.name], ['Falconry', 'Skythrone Aviary']);
    });

    test('uses the Walker template for a planeswalker face', () => {
        const result = convert({
            shape: 'modal double faced',
            card_name: 'Mage, Unbound', cost: '{1}{R}', type: 'Legendary Planeswalker — Mage', loyalty: '3',
            special_text: '[+1]: Draw a card.',
            card_name2: 'Spark', cost2: '{R}', type2: 'Instant', rules_text2: 'Shock.'
        });
        assert.equal(result.card.front.template, 'magic/M15/Walker');
        assert.equal(result.card.front.rulesText, '+1: Draw a card.');
        assert.equal(result.card.front.faceSymbol, 'modal_front/autodetect');
    });

    test('uses the Walker template for a planeswalker back face', () => {
        const result = convert({
            shape: 'transform double faced',
            card_name: 'Mage', cost: '{1}{R}', type: 'Legendary Creature — Human', pt: '1/1',
            card_name2: 'Mage, Unbound', type2: 'Legendary Planeswalker — Mage', loyalty2: '3',
            special_text2: '[+1]: Draw a card.', color2: 'R'
        });
        assert.equal(result.card.back.template, 'magic/M15/Walker');
        assert.equal(result.card.back.rulesText, '+1: Draw a card.');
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

describe('emblem', () => {
    test('keeps its type line and takes the emblem rarity', () => {
        const result = convert({
            shape: 'token', card_name: 'Rheila, Haunted Healer', type: 'Emblem — Rheila',
            rules_text: 'You may cast creature spells from your graveyard.'
        });
        assert.equal(result.layout, 'emblem');
        const card = result.card.front;
        assert.equal(card.template, 'magic/M20/Emblem');
        assert.deepEqual([card.superType, card.subType, card.rarity], ['Emblem', 'Rheila', 'emblem']);
    });

    test('rejects an emblem without text', () => {
        assert.equal(convert({ shape: 'token', card_name: 'Emblem', type: 'Emblem' }).rejected, 'emblem-without-text');
    });
});

describe('helper cards', () => {
    test('reads a card of color-pair lines as draft archetypes, keeping its bold names', () => {
        const result = convert({
            shape: 'token', card_name: 'Set Guide', type: '',
            rules_text: '{W}{U} [b]Fliers[/b] Go up.\n{U}{B} [b][b] Mill[/b][/b] Go down.\n{B}{R} [b]Sacrifice[/b] Go out.'
        });
        assert.equal(result.layout, 'archetypes');
        assert.deepEqual(result.artSlots, []);
        assert.equal(result.card.front.template, 'magic/M20/Archetypes');
        assert.equal(result.card.front.rulesText, '{W}{U} *Fliers* Go up.\n{U}{B} *Mill* Go down.\n{B}{R} *Sacrifice* Go out.');
        assert.equal(result.card.front.rarity, 'ad');
    });

    test('makes reminder cards mechanic cards, captioned by their kind half of the time', () => {
        const card = { shape: 'token', card_name: 'Blessing', type: 'Token Reminder', rules_text: 'You have it.' };
        const odd = converter.convert({ ...card }, { seed: 1 });
        assert.equal(odd.layout, 'reminder');
        assert.equal(odd.card.front.template, 'magic/M20/Mechanic');
        assert.deepEqual([odd.card.front.preText, odd.card.front.rulesText], ['Reminder', 'You have it.']);
        assert.equal(converter.convert({ ...card }, { seed: 2 }).card.front.preText, '');
    });

    test('leads with the first paragraph on some uncaptioned cards', () => {
        const card = { shape: 'token', card_name: 'Loan', type: '', rules_text: 'Track debt here.\nPay it back.' };
        const front = converter.convert(card, { seed: 0 }).card.front;
        assert.deepEqual([front.preText, front.rulesText], ['Track debt here.', 'Pay it back.']);
    });

    test('leaves typed tokens and untyped cards alone', () => {
        assert.equal(convert({ shape: 'token', card_name: 'Clue', type: 'Token Artifact — Clue' }).layout, 'token');
        assert.equal(convert({ shape: 'normal', card_name: 'UW03', type: '', cost: '{1}' }).layout, 'main');
    });
});

describe('land', () => {
    test('takes lands without rules text, and leaves the others main', () => {
        const forest = convert({ shape: 'normal', card_name: 'Forest', type: 'Basic Land — Forest' });
        assert.equal(forest.layout, 'land');
        assert.equal(forest.card.front.template, 'magic/M15/Main');
        const grove = convert({
            shape: 'normal', card_name: 'Grove', type: 'Land', rules_text: '{T}: Add {G}.'
        });
        assert.equal(grove.layout, 'main');
    });
});
