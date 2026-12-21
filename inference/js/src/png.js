import { deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPES = { 3: 2, 4: 6 };
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(bytes) {
    let c = 0xffffffff;
    for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typed));
    return Buffer.concat([length, typed, crc]);
}

function upFiltered({ data, width, height, channels }) {
    const stride = width * channels;
    const rows = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y++) {
        const at = y * (stride + 1);
        rows[at] = y ? 2 : 0;
        for (let x = 0; x < stride; x++) {
            const above = y ? data[(y - 1) * stride + x] : 0;
            rows[at + 1 + x] = data[y * stride + x] - above;
        }
    }
    return rows;
}

export function encodePng(image) {
    const colorType = COLOR_TYPES[image.channels];
    if (colorType === undefined)
        throw new Error(`Cannot encode ${image.channels} channels as PNG`);
    const header = Buffer.alloc(13);
    header.writeUInt32BE(image.width, 0);
    header.writeUInt32BE(image.height, 4);
    header.set([8, colorType, 0, 0, 0], 8);
    return Buffer.concat([
        SIGNATURE,
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(upFiltered(image))),
        chunk('IEND', Buffer.alloc(0))
    ]);
}
