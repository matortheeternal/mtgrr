import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { cardFacts, framedTemplate } from './rules.js';

const SEEN = {
    renderer: 'card-magician',
    layout: 'normal',
    rarity: 'rare',
    indicator: [0, 0, 0, 0, 0],
    face: 'none'
};

describe('Magic layout rules', () => {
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
});
