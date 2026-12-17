import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Rejection } from '../../card-magician/designs/m15.js';
import { scryfallCard } from './scryfall.js';

// Card Magician's short mana notation ("2GW") in braces, as mana-scribe writes it.
const braces = symbols => symbols.replace(/(\d+|[WUBRGCX])/g, '{$1}');

function design(front, layout = 'main') {
    return {
        layout,
        card: { front: { name: 'Test Card', superType: 'Creature', subType: 'Elf', rulesText: 'Flying', rarity: 'rare', ...front } }
    };
}

describe('scryfallCard', () => {
    test('builds the Scryfall card Card Conjurer imports', () => {
        const card = scryfallCard(design({
            manaCost: { symbols: '2G' }, flavorText: 'Leaves.', showPT: true, power: '2', toughness: '3'
        }), braces);
        assert.deepEqual(card, {
            name: 'Test Card', mana_cost: '{2}{G}', type_line: 'Creature — Elf', oracle_text: 'Flying',
            flavor_text: 'Leaves.', power: '2', toughness: '3', rarity: 'rare', set: '', lang: 'en'
        });
    });

    test('writes Phyrexian mana as Scryfall does and emphasis as Card Conjurer markup', () => {
        const card = scryfallCard(design({ rulesText: '{H/G}: _Ferocious_ — Draw.' }), braces);
        assert.equal(card.oracle_text, '{G/P}: {i}Ferocious{/i} — Draw.');
    });

    test('rejects what Card Conjurer would draw differently from the design', () => {
        const rejected = (front, layout) => {
            try {
                scryfallCard(design(front, layout), braces);
                return null;
            } catch (error) {
                assert.ok(error instanceof Rejection);
                return error.reason;
            }
        };
        assert.equal(rejected({ rulesText: 'Look // here' }), 'cc-markup');
        assert.equal(rejected({ rulesText: '{flavor}' }), 'cc-markup');
        assert.equal(rejected({ name: 'A-Test' }), 'cc-markup');
        assert.equal(rejected({ rulesText: '{HALF}' }), 'cc-symbols');
        assert.equal(rejected({ superType: '', subType: '' }), 'cc-type');
        assert.equal(rejected({}, 'walker'), 'cc-layout-walker');
    });
});
