import { inflateRawSync } from 'node:zlib';

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const END_RECORD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const ZIP64_MARK = 0xffffffff;

function endOfDirectory(bytes) {
    const earliest = Math.max(0, bytes.length - END_RECORD_SIZE - MAX_COMMENT);
    for (let at = bytes.length - END_RECORD_SIZE; at >= earliest; at--)
        if (bytes.readUInt32LE(at) === END_OF_DIRECTORY) return at;
    throw new Error('Not a zip archive');
}

function directoryEntry(bytes, at) {
    if (bytes.readUInt32LE(at) !== DIRECTORY_ENTRY)
        throw new Error('Damaged zip directory');
    const nameLength = bytes.readUInt16LE(at + 28);
    const entry = {
        method: bytes.readUInt16LE(at + 10),
        compressedSize: bytes.readUInt32LE(at + 20),
        size: bytes.readUInt32LE(at + 24),
        headerOffset: bytes.readUInt32LE(at + 42),
        name: bytes.toString('utf8', at + 46, at + 46 + nameLength)
    };
    const extras = bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    return { entry, next: at + 46 + nameLength + extras };
}

export function zipEntries(bytes) {
    const end = endOfDirectory(bytes);
    const count = bytes.readUInt16LE(end + 10);
    const entries = new Map();
    let at = bytes.readUInt32LE(end + 16);
    for (let i = 0; i < count; i++) {
        const { entry, next } = directoryEntry(bytes, at);
        entries.set(entry.name, entry);
        at = next;
    }
    return entries;
}

function entryData(bytes, entry) {
    const at = entry.headerOffset;
    if (bytes.readUInt32LE(at) !== LOCAL_HEADER)
        throw new Error(`Damaged zip entry ${entry.name}`);
    const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    return bytes.subarray(start, start + entry.compressedSize);
}

export function readZipEntry(bytes, entry) {
    if (entry.compressedSize === ZIP64_MARK)
        throw new Error(`${entry.name} needs zip64`);
    const data = entryData(bytes, entry);
    if (entry.method === STORED) return Buffer.from(data);
    if (entry.method !== DEFLATED)
        throw new Error(`${entry.name}: unsupported compression`);
    return inflateRawSync(data);
}
