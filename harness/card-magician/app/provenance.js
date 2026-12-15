// Records which Card Magician build produced a dataset.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { sha256File } from '../../lib/hash.js';

const run = promisify(execFile);

async function git(root, args) {
    const { stdout } = await run('git', ['-C', root, ...args]);
    return stdout.trim();
}

async function bundleInfo(filePath) {
    const info = await stat(filePath);
    return { path: filePath, modified: info.mtime.toISOString(), sha256: await sha256File(filePath) };
}

export async function cardMagicianProvenance(root) {
    const status = await git(root, ['status', '--porcelain']);
    const { stdout: electronVersion } = await run(electronBinary(root), ['--version']);
    return {
        root,
        commit: await git(root, ['rev-parse', 'HEAD']),
        commitDate: await git(root, ['log', '-1', '--format=%cI']),
        dirty: status ? status.split('\n') : [],
        electron: electronVersion.trim(),
        bundles: {
            app: await bundleInfo(path.join(root, 'resources/js/main.js')),
            magic: await bundleInfo(path.join(root, 'extensions/games/magic/main.js'))
        }
    };
}

export function electronBinary(root) {
    return path.join(root, 'node_modules/electron/dist/electron');
}

/**
 * Card Magician must be built for the harness to render what its source says.
 */
export function staleBuildWarnings(provenance) {
    const warnings = [];
    const built = Date.parse(provenance.bundles.app.modified);
    if (Date.parse(provenance.commitDate) > built)
        warnings.push('resources/js/main.js is older than the checked-out commit; run npm run build');
    const sourceChanges = provenance.dirty.filter(line => /\s(src|extensions)\//.test(line));
    if (sourceChanges.length)
        warnings.push(`uncommitted source changes may or may not be built: ${sourceChanges.join(', ')}`);
    return warnings;
}
