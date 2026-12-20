import assert from 'node:assert/strict';
import test from 'node:test';
import { components, keepByMask } from './detector.js';

test('components finds 4-connected run blobs and keepByMask filters lines', () => {
    const mask = new Uint8Array([
        1, 1, 0, 1,
        0, 1, 0, 1,
        0, 0, 0, 0
    ]);
    const blobs = components(mask, 3, 4);
    assert.equal(blobs.length, 2);

    const grid = ['1111', '1111', '0000', '0000'];
    const kept = keepByMask([
        { baseline: 12, left: 2, right: 20, em: 10, symbols: false },
        { baseline: 30, left: 2, right: 20, em: 10, symbols: false }
    ], grid);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].baseline, 12);
});
