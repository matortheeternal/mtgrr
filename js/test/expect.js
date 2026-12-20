import assert from 'node:assert/strict';

export function expect(actual) {
    return {
        toBe: expected => assert.equal(actual, expected),
        toEqual: expected => assert.deepEqual(actual, expected),
        toBeNull: () => assert.equal(actual, null)
    };
}
