import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Rejection } from '../../card-magician/designs/m15.js';
import { mseCard, taggedText } from './mseCard.js';

const FACE = {
    name: 'Test', manaCost: { symbols: '2B/G' }, superType: 'Legendary Creature', subType: 'Elf',
    rarity: 'mythic', illustrator: 'Someone', flavorText: null
};

describe('taggedText', () => {
    test('turns symbol runs into one <sym> each and _emphasis_ into <i>', () => {
        assert.equal(taggedText('{2}{G/U}, {T}: _Hello_ there.'), '<sym>2G/U</sym>, <sym>T</sym>: <i>Hello</i> there.');
    });

    test('rejects angle brackets, which MSE reads as tags', () => {
        assert.throws(() => taggedText('a <b> c'), Rejection);
    });
});

describe('mseCard', () => {
    test('writes a main card with its cost in MSE notation and flavor in <i-flavor>', () => {
        const card = mseCard({ layout: 'main', card: { front: {
            ...FACE, rulesText: 'Flying', flavorText: 'Quiet.', showPT: true, power: '2', toughness: '3'
        } } });
        assert.equal(card.stylesheet, 'm15-altered');
        assert.equal(card.fields.casting_cost, '2B/G');
        assert.equal(card.fields.super_type, '<word-list-type-en>Legendary Creature</word-list-type-en>');
        assert.equal(card.fields.rarity, 'mythic rare');
        assert.equal(card.fields.flavor_text, '<i-flavor>Quiet.</i-flavor>');
        assert.deepEqual([card.fields.power, card.fields.toughness], ['2', '3']);
    });

    test('puts each planeswalker ability in a level text, with its cost typed as MSE users do', () => {
        const card = mseCard({ layout: 'walker', card: { front: {
            ...FACE, rulesText: 'Static.\n+1: Draw.\n−3: Pay {X}.', loyalty: '4'
        } } });
        assert.equal(card.fields.level_1_text, 'Static.');
        assert.equal(card.fields.loyalty_cost_1, undefined);
        assert.deepEqual([card.fields.loyalty_cost_2, card.fields.level_2_text], ['+1', 'Draw.']);
        assert.deepEqual([card.fields.loyalty_cost_3, card.fields.level_3_text], ['-3', 'Pay <sym>X</sym>.']);
        assert.equal(card.fields.loyalty, '4');
    });

    test('gives a saga one text box per chapter entry, with chapters snapped to their boxes', () => {
        const card = mseCard({ layout: 'saga', card: { front: {
            ...FACE, rulesText: 'I, II — Scry 1.\nIII — Draw a card.'
        } } });
        assert.deepEqual([card.fields.level_1_text, card.fields.level_2_text], ['Scry 1.', 'Draw a card.']);
        assert.deepEqual(card.styling, { chapter_textboxes: 'two', snap_chapter_to_box: '1,1,2' });
    });

    test('rejects layouts without an MSE stylesheet', () => {
        assert.throws(() => mseCard({ layout: 'split', card: { front: FACE } }), Rejection);
    });
});
