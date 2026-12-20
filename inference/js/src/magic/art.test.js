import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { artBoxes, visibilityFor } from './art.js';

describe('Magic art boxes', () => {
    it('computes template, anchored, clear, split, and Card Conjurer art boxes', () => {
        const cm = (template, extra = {}) => ({
            renderer: 'card-magician', layout: 'normal',
            template, sourceTemplate: template, ...extra
        });
        const typeLine = baseline => ({ region: 'type', baseline });

        expect(artBoxes(cm('magic/M15/Main'), []))
            .toEqual([['artImage', [56, 116, 636, 469]]]);
        expect(artBoxes(cm('magic/M15/Token'), [typeLine(896)])[0][1])
            .toEqual([54, 118, 642, 740]);
        expect(artBoxes(cm('magic/M15/Token'), [typeLine(300)])[0][1])
            .toEqual([54, 118, 642, 588]);
        expect(artBoxes(cm('magic/M15/Main'), [typeLine(627)], true)[0][1])
            .toEqual([30, 116, 690, 468]);
        expect(artBoxes(cm('magic/M15/Split', { layout: 'split' }), []).map(b => b[0]))
            .toEqual(['top.artImage', 'bottom.artImage']);

        const cc = artBoxes({
            renderer: 'card-conjurer', layout: 'normal',
            template: 'magic/M15/Saga', sourceTemplate: 'cc/m15Regular'
        }, []);
        expect(cc[0][1].map(Math.round)).toEqual([375, 118, 319, 759]);
    });

    it('picks nearest measured visibility map', () => {
        const maps = {
            'magic/M15/Token': [
                { slot: 0, box: [54, 118, 642, 588], map: 'short' },
                { slot: 0, box: [54, 118, 642, 740], map: 'tall' }
            ]
        };
        expect(visibilityFor(maps, 'magic/M15/Token', 0, [54, 118, 642, 700]))
            .toBe('tall');
        expect(visibilityFor(maps, 'mse/m15-altered', 0, [58, 118, 632, 462]))
            .toBeNull();
    });
});
