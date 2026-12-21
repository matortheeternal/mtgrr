import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from '../src/checksums.js';
import { readZipEntry, zipEntries } from '../src/zip.js';

const MODEL_FILE = /^(?:[\w-]+\.onnx|config\.json|masks\.json|art\.json|art\/\d+\.png)$/;
const MODELS_TAG = /^models-(\d+\.\d+\.\d+)$/;
const GITHUB_REPOSITORY = /github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/;
const PACKAGE = new URL('../package.json', import.meta.url);
const MANIFEST = new URL('../models.json', import.meta.url);

const { values } = parseArgs({
    options: {
        archive: { type: 'string' },
        tag: { type: 'string' }
    }
});

function releaseVersion(tag) {
    const match = MODELS_TAG.exec(tag ?? '');
    if (!match) throw new Error('--tag must look like models-3.2.0');
    return match[1];
}

function repository() {
    const { url } = JSON.parse(fs.readFileSync(PACKAGE, 'utf8')).repository;
    return GITHUB_REPOSITORY.exec(url)[1];
}

function fileChecksums(bytes) {
    const entries = [...zipEntries(bytes)].filter(([name]) => MODEL_FILE.test(name));
    if (!entries.some(([name]) => name === 'config.json'))
        throw new Error(`${values.archive} has no config.json at its top level`);
    const checksum = ([name, entry]) => {
        const contents = readZipEntry(bytes, entry);
        return [name, { sha256: sha256(contents), size: contents.length }];
    };
    return Object.fromEntries(entries.map(checksum).sort(([a], [b]) => a < b ? -1 : 1));
}

function manifest() {
    const version = releaseVersion(values.tag);
    if (!values.archive) throw new Error('--archive is required');
    const bytes = fs.readFileSync(values.archive);
    const base = `https://github.com/${repository()}/releases/download`;
    const url = `${base}/${values.tag}/${path.basename(values.archive)}`;
    return {
        version,
        name: values.tag,
        archive: { url, sha256: sha256(bytes), size: bytes.length },
        files: fileChecksums(bytes)
    };
}

const written = manifest();
fs.writeFileSync(MANIFEST, `${JSON.stringify(written, null, 2)}\n`);
console.log(`models.json: ${written.name}, ${Object.keys(written.files).length} files`);
