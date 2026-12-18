// Needs a Card Magician checkout for mana-scribe (CARD_MAGICIAN_ROOT, default
// ~/git/card-magician).
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { loadManaScribe } from './symbols.js';
import { coloredSymbols, postTextPool, withPhyrexian, withSagaPostText } from './variants.js';

const CARD_MAGICIAN_ROOT = process.env.CARD_MAGICIAN_ROOT ?? path.join(os.homedir(), 'git/card-magician');
let manaScribe;
before(async () => { manaScribe = await loadManaScribe(CARD_MAGICIAN_ROOT); });

const card = () => ({
    front: {
        template: 'magic/M15/Main', name: 'Grove {G} Keeper', manaCost: { __type: 'ManaCost', symbols: '2GW/U' },
        rulesText: '{T}: Add {G}.\n{1}{R}, {T}: Draw a card.', flavorText: 'Not {G}.'
    }
});

test('coloredSymbols counts colored symbols in costs and rules, not hybrids or names', () => {
    assert.equal(coloredSymbols(card(), manaScribe), 3);
});

test('withPhyrexian rewrites every colored symbol when chosen', () => {
    const result = withPhyrexian(card(), 'id', 'seed', 1, manaScribe);
    assert.match(result.front.manaCost.symbols, /^2H\/[WUBRG]W\/U$/);
    assert.match(result.front.rulesText, /^\{T\}: Add \{H\/[WUBRG]\}\.\n\{1\}\{H\/[WUBRG]\}, \{T\}: Draw a card\.$/);
    assert.equal(result.front.name, 'Grove {G} Keeper');
    assert.equal(result.front.flavorText, 'Not {G}.');
    assert.equal(coloredSymbols(result, manaScribe), 0);
});

test('withPhyrexian is deterministic and leaves designs it does not choose', () => {
    assert.deepEqual(withPhyrexian(card(), 'id', 'seed', 1, manaScribe), withPhyrexian(card(), 'id', 'seed', 1, manaScribe));
    const original = card();
    assert.equal(withPhyrexian(original, 'id', 'seed', 0, manaScribe), original);
});

test('withPhyrexian picks every color across designs', () => {
    const colors = new Set();
    for (let i = 0; i < 40; i++)
        for (const [, color] of withPhyrexian(card(), `id${i}`, 'seed', 1, manaScribe).front.rulesText.matchAll(/\{H\/(.)\}/g))
            colors.add(color);
    assert.deepEqual([...colors].sort(), ['B', 'G', 'R', 'U', 'W']);
});

test('saga creatures without postText borrow a short paragraph', () => {
    const pool = postTextPool([{ card: card() }, { card: { front: { template: 'magic/M15/Main', rulesText: 'Flying\n(Reminder.)\n[-3]: Draw a card.\n• Draw a card.' } } }]);
    assert.deepEqual(pool, ['Flying', '{1}{R}, {T}: Draw a card.', '{T}: Add {G}.']);
    const saga = { front: { template: 'magic/M15/SagaCreature', rulesText: 'I — Draw a card.' } };
    const result = withSagaPostText(saga, 'id', 'seed', 1, pool);
    assert.ok(pool.includes(result.front.postText));
    assert.equal(saga.front.postText, undefined);
    const own = { front: { ...saga.front, postText: 'Trample' } };
    assert.equal(withSagaPostText(own, 'id', 'seed', 1, pool), own);
});
