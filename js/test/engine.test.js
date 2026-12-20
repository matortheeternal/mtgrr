import assert from 'node:assert/strict';
import test from 'node:test';
import {
    affineBicubic, cropImage, fillRect, pyRound, resize
} from '../src/engine/pillow.js';
import { components, keepByMask } from '../src/engine/detector.js';

test('pyRound uses round-half-to-even like Python', () => {
    assert.equal(pyRound(2.5), 2);
    assert.equal(pyRound(3.5), 4);
    assert.equal(pyRound(-2.5), -2);
    assert.equal(pyRound(-1.5), -2);
    assert.equal(pyRound(2.6), 3);
    assert.equal(pyRound(2.4), 2);
});

test('cropImage pads out-of-bounds areas with black', () => {
    const img = {
        data: new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]),
        width: 2,
        height: 2,
        channels: 3
    };
    const cropped = cropImage(img, -1, 0, 2, 2);
    assert.equal(cropped.width, 3);
    assert.equal(cropped.height, 2);
    assert.deepEqual([...cropped.data.slice(0, 6)], [0, 0, 0, 10, 20, 30]);
});

test('fillRect paints a clipped rectangle without mutating the source', () => {
    const img = {
        data: new Uint8Array(4 * 4 * 3).fill(10),
        width: 4,
        height: 4,
        channels: 3
    };
    const filled = fillRect(img, [1, 1, 10, 3], [128, 128, 128]);
    assert.equal(img.data[(1 * 4 + 1) * 3], 10);
    assert.equal(filled.data[(1 * 4 + 1) * 3], 128);
    assert.equal(filled.data[(0 * 4 + 0) * 3], 10);
});

test('resize and affineBicubic preserve constant images', () => {
    const solid = {
        data: new Uint8Array(10 * 12 * 3).fill(77),
        width: 12,
        height: 10,
        channels: 3
    };
    for (const kind of ['bicubic', 'bilinear', 'box']) {
        const out = resize(solid, 6, 5, kind);
        assert.equal(out.width, 6);
        assert.equal(out.height, 5);
        assert.ok(out.data.every(v => v === 77), `expected 77 for ${kind}`);
    }
    const warped = affineBicubic(solid, 8, 4, [1, 0, 1, 0, 1, 1]);
    assert.ok(warped.data.every(v => v === 77));
});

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
