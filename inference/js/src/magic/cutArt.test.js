import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { cutArt } from './cutArt.js';

const IMAGE = {
    data: Uint8Array.from([10, 11, 12, 20, 21, 22, 30, 31, 32, 40, 41, 42]),
    width: 2, height: 2, channels: 3
};

function gray(data, width, height) {
    return { data, width, height, channels: 1 };
}

describe('cutArt', () => {
    it('leaves the art transparent where the frame covers a corner', () => {
        const image = { ...gray(new Uint8Array(243).fill(100), 9, 9), channels: 3 };
        const data = new Uint8Array(81).fill(255);
        for (let y = 0; y < 4; y++) data.fill(0, y * 9, y * 9 + 4);
        const cut = cutArt(image, [0, 0, 9, 9], gray(data, 9, 9), 250);
        expect([cut.width, cut.height]).toEqual([5, 5]);
        expect([...cut.data.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
        expect([...cut.data.subarray(-4)]).toEqual([100, 100, 100, 255]);
    });

    it('leaves out the art next to the frame', () => {
        const image = { ...gray(new Uint8Array(147).fill(100), 7, 7), channels: 3 };
        const data = new Uint8Array(49).fill(255);
        for (let y = 0; y < 7; y++) {
            image.data.fill(0, (y * 7 + 1) * 3, (y * 7 + 2) * 3);
            data[y * 7] = 0;
        }
        const cut = cutArt(image, [0, 0, 7, 7], gray(data, 7, 7), 250);
        expect([cut.width, cut.height]).toEqual([2, 3]);
        expect([...cut.data.subarray(0, 4)]).toEqual([100, 100, 100, 255]);
    });

    it('cuts the whole box, black past the image, without a map', () => {
        const cut = cutArt(IMAGE, [1, 1, 2, 1], null, 250);
        expect([cut.width, cut.height]).toEqual([2, 1]);
        expect([...cut.data]).toEqual([40, 41, 42, 255, 0, 0, 0, 255]);
    });
});
