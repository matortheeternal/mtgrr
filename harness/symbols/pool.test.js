import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXCLUDED, pickSymbol } from './pool.js';

const excluded = [...EXCLUDED.keys()][0];
const pool = [{ id: 'a/1' }, { id: excluded }, { id: 'a/2' }, { id: 'a/3' }];

test('pickSymbol never picks an excluded symbol', () => {
    for (let i = 0; i < 500; i++)
        assert.notEqual(pickSymbol(pool, `design-${i}`, 7).id, excluded);
});

test('pickSymbol keeps the pick of designs that did not land on an excluded symbol', () => {
    const open = pool.map(symbol => symbol.id === excluded ? { id: 'a/0' } : symbol);
    let same = 0;
    for (let i = 0; i < 500; i++) {
        const before = pickSymbol(open, `design-${i}`, 7);
        if (before.id === 'a/0') continue;
        assert.equal(pickSymbol(pool, `design-${i}`, 7).id, before.id);
        same++;
    }
    assert.ok(same > 300);
});

test('pickSymbol refuses a pool of only excluded symbols', () => {
    assert.throws(() => pickSymbol([{ id: excluded }], 'design', 7));
});
