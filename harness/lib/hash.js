import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export function sha256(value) {
    return createHash('sha256').update(value).digest('hex');
}

export async function sha256File(filePath) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex');
}
