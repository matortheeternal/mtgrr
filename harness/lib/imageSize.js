import { open } from 'node:fs/promises';

// JPEG start-of-frame markers carry the image size; DHT/DAC/JPG are excluded.
const START_OF_FRAME = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf
]);
const HEADER_BYTES = 256 * 1024;

function jpegSize(bytes) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) return null;
        const marker = bytes[offset + 1];
        const length = bytes.readUInt16BE(offset + 2);
        if (START_OF_FRAME.has(marker)) {
            return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
        }
        offset += 2 + length;
    }
    return null;
}

function pngSize(bytes) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function isPng(bytes) {
    return bytes.readUInt32BE(0) === 0x89504e47;
}

function isJpeg(bytes) {
    return bytes[0] === 0xff && bytes[1] === 0xd8;
}

export async function readImageSize(filePath) {
    const file = await open(filePath);
    try {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
        const bytes = buffer.subarray(0, bytesRead);
        if (isPng(bytes)) return pngSize(bytes);
        if (isJpeg(bytes)) return jpegSize(bytes);
        return null;
    } finally {
        await file.close();
    }
}
