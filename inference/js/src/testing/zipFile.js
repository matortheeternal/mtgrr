import { deflateRawSync } from 'node:zlib';

function header(fields) {
    const bytes = Buffer.alloc(fields.reduce((total, [size]) => total + size, 0));
    let at = 0;
    for (const [size, value] of fields) {
        if (size === 4) bytes.writeUInt32LE(value, at);
        if (size === 2) bytes.writeUInt16LE(value, at);
        at += size;
    }
    return bytes;
}

export function zipFile(files) {
    const locals = [];
    const directory = [];
    let offset = 0;
    Object.entries(files).forEach(([name, contents], index) => {
        const method = index % 2 ? 8 : 0;
        const data = method ? deflateRawSync(contents) : contents;
        const nameBytes = Buffer.from(name);
        const sizes = [
            [4, 0], [4, data.length], [4, contents.length], [2, nameBytes.length], [2, 0]
        ];
        const local = header([
            [4, 0x04034b50], [2, 20], [2, 0], [2, method], [4, 0], ...sizes
        ]);
        locals.push(local, nameBytes, data);
        directory.push(header([
            [4, 0x02014b50], [2, 20], [2, 20], [2, 0], [2, method], [4, 0], ...sizes,
            [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]
        ]), nameBytes);
        offset += local.length + nameBytes.length + data.length;
    });
    const directoryBytes = Buffer.concat(directory);
    const count = Object.keys(files).length;
    const end = header([
        [4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count],
        [4, directoryBytes.length], [4, offset], [2, 0]
    ]);
    return Buffer.concat([...locals, directoryBytes, end]);
}
