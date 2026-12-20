import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { illustrator } from './credit.js';

function footer(region, text, baseline = 1000) {
    return { region, text, baseline, left: 40, right: 120, em: 14 };
}

describe('Magic artist credit (credit.js illustrator)', () => {
    it('reads the credit line', () => {
        const lines = [footer('illustrator', 'Ota Pic'), footer('number', '0028')];
        expect(illustrator(lines, 'magic/M15/Main')).toBe('Ota Pic');
        expect(illustrator([footer('number', '0028')], 'magic/M15/Main')).toBe(null);
    });

    it('drops the label Classic templates print', () => {
        const classic = [footer('illustrator', 'Illus. Zao Li')];
        expect(illustrator(classic, 'magic/Classic/Main')).toBe('Zao Li');
        const token = [footer('illustrator', 'Illus. Steve Kane')];
        expect(illustrator(token, 'mse/m15-mainframe-tokens')).toBe('Illus. Steve Kane');
    });

    it('joins pieces on one row and takes the first row', () => {
        const lines = [
            { ...footer('illustrator', 'Kev'), right: 70 },
            { ...footer('illustrator', 'Walker'), left: 80 },
            footer('illustrator', 'Illus. Other', 1100)
        ];
        expect(illustrator(lines, 'magic/Classic/Split')).toBe('Kev Walker');
    });

    it('reads one half of a split card', () => {
        const halves = [
            footer('illustrator', 'Illus. Zao Li'),
            { ...footer('illustrator', 'Illus. Zao Li'), left: 500, right: 580 }
        ];
        expect(illustrator(halves, 'magic/Classic/Split')).toBe('Zao Li');
        const doubled = [footer('illustrator', 'Illus. Illus. rk post')];
        expect(illustrator(doubled, 'magic/Classic/Token')).toBe('Illus. rk post');
    });
});
