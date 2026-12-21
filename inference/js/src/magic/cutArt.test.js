import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { cutArt } from './cutArt.js';

const IMAGE = {
    data: Uint8Array.from([10, 11, 12, 20, 21, 22, 30, 31, 32, 40, 41, 42]),
    width: 2, height: 2, channels: 3
};

describe('cutArt', () => {
    it('keeps the art where it fully shows and leaves the rest transparent', () => {
        const data = Uint8Array.from([255, 0]);
        const visibility = { data, width: 2, height: 1, channels: 1 };
        const cut = cutArt(IMAGE, [0, 0, 2, 1], visibility, 250);
        expect([...cut.data]).toEqual([10, 11, 12, 255, 0, 0, 0, 0]);
    });

    it('cuts the whole box, black past the image, without a map', () => {
        const cut = cutArt(IMAGE, [1, 1, 2, 1], null, 250);
        expect([cut.width, cut.height]).toEqual([2, 1]);
        expect([...cut.data]).toEqual([40, 41, 42, 255, 0, 0, 0, 255]);
    });
});
