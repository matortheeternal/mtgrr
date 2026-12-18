import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { patchZeroAscentTtf } from './render.js';

// Builds a minimal valid TrueType SFNT with head, hhea, and OS/2 tables.
function makeTtf({ hheaAscent, hheaDescent = 0, winAscent = 779, winDescent = 178, typoAscent = 633, typoDescent = -167, typoGap = 60 }) {
    const tables = [
        { tag: 'OS/2', data: Buffer.alloc(78) },
        { tag: 'head', data: Buffer.alloc(54) },
        { tag: 'hhea', data: Buffer.alloc(36) }
    ];
    tables[0].data.writeInt16BE(typoAscent, 68);
    tables[0].data.writeInt16BE(typoDescent, 70);
    tables[0].data.writeInt16BE(typoGap, 72);
    tables[0].data.writeUInt16BE(winAscent, 74);
    tables[0].data.writeUInt16BE(winDescent, 76);
    tables[2].data.writeInt16BE(hheaAscent, 4);
    tables[2].data.writeInt16BE(hheaDescent, 6);

    const headerSize = 12 + tables.length * 16;
    let offset = headerSize;
    const chunks = [Buffer.alloc(headerSize)];
    chunks[0].writeUInt32BE(0x00010000, 0);
    chunks[0].writeUInt16BE(tables.length, 4);
    tables.forEach((table, index) => {
        const padded = (table.data.length + 3) & ~3;
        const dir = 12 + index * 16;
        chunks[0].write(table.tag, dir, 4, 'ascii');
        chunks[0].writeUInt32BE(offset, dir + 8);
        chunks[0].writeUInt32BE(table.data.length, dir + 12);
        chunks.push(table.data);
        if (padded > table.data.length) chunks.push(Buffer.alloc(padded - table.data.length));
        offset += padded;
    });
    return Buffer.concat(chunks);
}

describe('patchZeroAscentTtf', () => {
    test('fills zero hhea ascent/descent from OS/2 win metrics and updates checksums', () => {
        const broken = makeTtf({ hheaAscent: 0, winAscent: 779, winDescent: 178 });
        const patched = patchZeroAscentTtf(broken);
        assert.ok(patched);
        const hheaOffset = patched.readUInt32BE(12 + 2 * 16 + 8);
        assert.equal(patched.readInt16BE(hheaOffset + 4), 779);
        assert.equal(patched.readInt16BE(hheaOffset + 6), -178);
        assert.equal(patched.readInt16BE(hheaOffset + 8), 0);
        // Whole-file checksum should equal 0xB1B0AFBA.
        let sum = 0;
        for (let i = 0; i < patched.length; i += 4) sum = (sum + patched.readUInt32BE(i)) >>> 0;
        assert.equal(sum, 0xB1B0AFBA);
        // Patching the already-fixed font is a no-op.
        assert.equal(patchZeroAscentTtf(patched), null);
    });

    test('leaves fonts with positive hhea ascent or non-TTF data alone', () => {
        assert.equal(patchZeroAscentTtf(makeTtf({ hheaAscent: 633 })), null);
        assert.equal(patchZeroAscentTtf(Buffer.from('not a font')), null);
    });
});
