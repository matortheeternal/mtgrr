import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { battleFace, cardFacts, framedTemplate } from './rules.js';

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

    it('tells the M20 helper cards and Spotlight maps apart', () => {
        const helper = (facts, seen = {}) => {
            const lineFacts = {
                family: 'main', template: 'magic/M15/Main', nameCentred: true,
                typed: false, emblemType: false, ...facts
            };
            const found = cardFacts(lineFacts, { ...SEEN, frame: 'M20', ...seen });
            return [found.layout, found.template];
        };
        expect(helper({ nameBaseline: 57 }))
            .toEqual(['archetypes', 'magic/M20/Archetypes']);
        expect(helper({ nameBaseline: 200 })).toEqual(['reminder', 'magic/M20/Mechanic']);
        expect(helper({ nameBaseline: 804 }))
            .toEqual(['reminder', 'magic/M20/MechanicEmblem']);
        expect(helper({ nameBaseline: 98, typed: true, emblemType: true }))
            .toEqual(['emblem', 'magic/M20/Emblem']);
        const night = { frame: null, face: 'night' };
        expect(helper({ nameBaseline: 84, typed: true }, night))
            .toEqual(['transform', 'magic/Spotlight/Map']);
        expect(helper({ nameBaseline: 94, typed: true }, night))
            .toEqual(['transform', 'magic/M15/Main']);
        const walker = {
            family: 'walker', template: 'magic/M15/Walker', nameBaseline: 84
        };
        expect(helper(walker, night)).toEqual(['transform', 'magic/M15/Walker']);
    });

    it('reads a transforming battle and a back triangle as transforming', () => {
        const name = left => [{ region: 'name', baseline: 90, left, right: 500 }];
        expect(battleFace(name(200))).toBe(true);
        expect(battleFace(name(144))).toBe(false);
        const back = cardFacts({ family: 'main', template: 'magic/M15/Main' },
                               { ...SEEN, face: 'back_triangle' });
        expect(back.layout).toBe('transform');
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
