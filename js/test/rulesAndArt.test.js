import { describe, it } from 'node:test';
import { expect } from './expect.js';
import { cardFacts, framedTemplate } from '../src/magic/rules.js';
import { artBoxes, visibilityFor } from '../src/magic/art.js';

const SEEN = {
    renderer: 'card-magician',
    layout: 'normal',
    rarity: 'rare',
    indicator: [0, 0, 0, 0, 0],
    face: 'none'
};

describe('Magic layout rules and art boxes', () => {
    it('decides layout and template from family', () => {
        const found = cardFacts(
            { family: 'sagaCreature', template: 'magic/M15/SagaCreature' }, SEEN
        );
        expect(found.layout).toBe('saga');
        expect(found.template).toBe('magic/M15/SagaCreature');
        expect(found.colorIndicator).toBeNull();
    });

    it('uses face symbol to set double-faced layout', () => {
        const found = cardFacts(
            { family: 'walker', template: 'magic/M15/Walker' },
            { ...SEEN, face: 'modal_back' }
        );
        expect(found.layout).toBe('modal');
        expect(found.template).toBe('magic/M15/Walker');
        expect(found.faceSymbol).toBe('modal_back');
    });

    it('draws only tokens in the M20 frame', () => {
        const found = cardFacts(
            { family: 'main', template: 'magic/M15/Main' }, { ...SEEN, frame: 'M20' }
        );
        expect([found.layout, found.template, found.frame])
            .toEqual(['token', 'magic/M15/Token', 'M20']);
    });

    it('names the template in the frame style seen', () => {
        expect(framedTemplate('magic/M15/Main', 'Classic')).toBe('magic/Classic/Main');
        expect(framedTemplate('magic/M15/Token', 'M20')).toBe('magic/M20/Token');
        expect(framedTemplate('magic/M15/Adventure', 'Classic'))
            .toBe('magic/M15/Adventure');
        expect(framedTemplate('magic/M15/Main', null)).toBe('magic/M15/Main');
    });

    it('takes rotated layouts from the image', () => {
        const found = cardFacts(
            { family: 'main', template: 'magic/M15/Main' },
            { ...SEEN, layout: 'room' }
        );
        expect(found.layout).toBe('room');
        expect(found.template).toBe('magic/M15/Room');
    });

    it('orders color indicator in WUBRG order', () => {
        const found = cardFacts(
            { family: 'main', template: 'magic/M15/Main' },
            { ...SEEN, indicator: [1, 0, 0, 0, 1] }
        );
        expect(found.colorIndicator).toEqual(['W', 'G']);
    });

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
