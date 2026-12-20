import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { rarity } from '../src/magic/assemble.js';

function footer(region, text, baseline = 1000) {
    return { region, text, baseline, left: 40, right: 120, em: 14 };
}

function summary(found) {
    return [found.rarity, found.from, found.uncertain];
}

describe('Magic rarity (assemble.js rarity)', () => {
    it('prefers the footer letter to the set symbol', () => {
        const lines = [footer('rarity', 'U'), footer('number', '0123')];
        const found = rarity(lines, 'rare', 0.99);
        expect(summary(found)).toEqual(['uncommon', 'footer', false]);
    });

    it('reads a letter run into the collector number', () => {
        const cases = [
            ['U 92/190', 'uncommon'], ['028/043R', 'rare'], ['M 7', 'mythic'],
            ['T 0012', 'token'], ['12★ S', 'special']
        ];
        for (const [text, expected] of cases) {
            const found = rarity([footer('number', text)], 'common', 0.5);
            expect([found.rarity, found.from]).toEqual([expected, 'number']);
        }
    });

    it('falls back to the symbol for a number without a letter', () => {
        for (const text of ['092/190', 'CR-12', 'A12', 'RC']) {
            const found = rarity([footer('number', text)], 'rare', 0.95);
            expect(summary(found)).toEqual(['rare', 'symbol', false]);
        }
    });

    it('marks an unsure symbol uncertain', () => {
        expect(summary(rarity([], 'mythic', 0.6))).toEqual(['mythic', 'symbol', true]);
        expect(rarity([], 'mythic').uncertain).toBe(false);
        expect(rarity([]).rarity).toBeNull();
    });

    it('gives tokens and basic lands their unprinted rarity', () => {
        expect(rarity([], 'common', 0.99, 'token').rarity).toBe('token');
        const basic = rarity([], 'common', 0.99, 'land', 'Basic Land — Forest');
        expect(basic.rarity).toBe('land');
        expect(rarity([], 'rare', 0.99, 'land', 'Land — Desert').rarity).toBe('rare');
        const printed = rarity([footer('rarity', 'C')], 'rare', 0.99, 'token');
        expect(printed.rarity).toBe('common');
    });

    it('skips a misread footer letter', () => {
        const lines = [footer('rarity', 'Ü'), footer('number', '5/9 R')];
        const found = rarity(lines, 'common', 0.99);
        expect([found.rarity, found.from]).toEqual(['rare', 'number']);
    });
});
