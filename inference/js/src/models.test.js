import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { expect } from './testing/expect.js';
import { zipFile } from './testing/zipFile.js';
import { readZipEntry, zipEntries } from './zip.js';
import { downloadModels } from './models.js';

const FILES = {
    'config.json': Buffer.from('{"reader": {}}'),
    'detector.onnx': Buffer.from('detector weights '.repeat(50)),
    'art/0.png': Buffer.from('art')
};

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function manifestFor(archive, names = ['config.json', 'detector.onnx']) {
    const checksum = name => [name, { sha256: sha256(FILES[name]) }];
    const files = Object.fromEntries(names.map(checksum));
    return {
        name: 'mtgrr-test',
        archive: { url: 'https://example.test/models.zip', sha256: sha256(archive) },
        files
    };
}

function fakeFetch(archive) {
    const calls = [];
    const fetchFile = async url => {
        calls.push(url);
        return { ok: true, arrayBuffer: async () => archive };
    };
    return { calls, fetchFile };
}

async function tempDir() {
    return fs.mkdtemp(path.join(os.tmpdir(), 'mtgrr-models-'));
}

describe('zip', () => {
    it('reads stored and deflated entries', () => {
        const archive = zipFile(FILES);
        const entries = zipEntries(archive);
        expect([...entries.keys()]).toEqual(Object.keys(FILES));
        for (const [name, contents] of Object.entries(FILES))
            expect(readZipEntry(archive, entries.get(name)).equals(contents)).toBe(true);
    });
});

describe('downloadModels', () => {
    it('unpacks the listed files from the archive once', async () => {
        const archive = zipFile(FILES);
        const manifest = manifestFor(archive);
        const { calls, fetchFile } = fakeFetch(archive);
        const cacheDir = await tempDir();
        const dir = await downloadModels({ cacheDir, manifest, fetch: fetchFile });
        expect((await fs.readdir(dir)).sort()).toEqual(['config.json', 'detector.onnx']);
        await downloadModels({ cacheDir, manifest, fetch: fetchFile });
        expect(calls.length).toBe(1);
    });

    it('refuses an archive that does not match its checksum', async () => {
        const manifest = manifestFor(zipFile(FILES));
        const changed = zipFile({ ...FILES, 'config.json': Buffer.from('{}') });
        const { fetchFile } = fakeFetch(changed);
        const cacheDir = await tempDir();
        const download = downloadModels({ cacheDir, manifest, fetch: fetchFile });
        await assert.rejects(download, /does not match its checksum/);
    });
});
