import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { expect } from './testing/expect.js';
import { zipFile } from './testing/zipFile.js';
import { readZipEntry, zipEntries } from './zip.js';
import {
    downloadModels, listModels, modelDirectory, modelManifest, removeModels
} from './models.js';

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
        version: '1.0.0',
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
        const names = (await fs.readdir(dir)).sort();
        expect(names).toEqual(['config.json', 'detector.onnx', 'models.json']);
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

async function cacheWithTestModels() {
    const archive = zipFile(FILES);
    const manifest = manifestFor(archive);
    const { calls, fetchFile } = fakeFetch(archive);
    const cacheDir = await tempDir();
    await downloadModels({ cacheDir, manifest, fetch: fetchFile });
    return { cacheDir, calls, fetchFile };
}

describe('the model cache', () => {
    it('lists each folder with its version and marks the current one', async () => {
        const { cacheDir } = await cacheWithTestModels();
        const { name: current } = await modelManifest();
        await fs.mkdir(path.join(cacheDir, current));
        const listed = await listModels({ cacheDir });
        const summary = listed.map(entry => [entry.name, entry.version, entry.current]);
        expect(summary).toEqual([[current, null, true], ['mtgrr-test', '1.0.0', false]]);
        expect(listed[1].size > 0).toBe(true);
    });

    it('lists nothing when the cache does not exist', async () => {
        const cacheDir = path.join(await tempDir(), 'missing');
        expect(await listModels({ cacheDir })).toEqual([]);
    });

    it('removes a folder by name and nothing outside the cache', async () => {
        const { cacheDir } = await cacheWithTestModels();
        await assert.rejects(removeModels('..', { cacheDir }), /not a model folder/);
        await assert.rejects(removeModels('../x', { cacheDir }), /not a model folder/);
        await assert.rejects(removeModels('other', { cacheDir }), /No models named/);
        await removeModels('mtgrr-test', { cacheDir });
        expect(await listModels({ cacheDir })).toEqual([]);
    });

    it('uses a cached folder by name, with its own checksums', async () => {
        const { cacheDir, calls, fetchFile } = await cacheWithTestModels();
        const options = { cacheDir, fetch: fetchFile, modelName: 'mtgrr-test' };
        await fs.rm(path.join(cacheDir, 'mtgrr-test', 'detector.onnx'));
        const dir = await modelDirectory(options);
        expect(dir).toBe(path.join(cacheDir, 'mtgrr-test'));
        expect(calls.length).toBe(2);
        const unknown = modelDirectory({ ...options, modelName: 'other' });
        await assert.rejects(unknown, /No models named other/);
    });
});
