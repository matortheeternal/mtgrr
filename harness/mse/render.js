// Runs Magic Set Editor to export a set's card images, with render labels.
//
// MSE keeps its settings, including the export zoom, in ~/.magicseteditor,
// and rewrites them on exit. Each run gets a home of its own: its settings
// file, and links to the installed data packages and resources. Fonts still
// come from the user's font directories.
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Export scale choices (Settings::scale_choices) start at selection 3.
const SCALE_CHOICES = [50, 66, 75, 80, 100, 120, 125, 150, 175, 200];

/**
 * Prepares an MSE home that exports at `scale` (1 is the stylesheet's own
 * size, 375x523 for M15). @returns {Promise<string>} the home directory
 */
export async function prepareHome(directory, { mseData, scale }) {
    const choice = SCALE_CHOICES.indexOf(Math.round(scale * 100));
    if (choice < 0) throw new Error(`MSE cannot export at scale ${scale}`);
    const userData = path.join(directory, '.magicseteditor');
    await mkdir(userData, { recursive: true });
    for (const name of ['data', 'resource'])
        await symlink(path.join(mseData, name), path.join(userData, name)).catch(error => {
            if (error.code !== 'EEXIST') throw error;
        });
    await writeFile(path.join(userData, 'mse.config'), [
        'mse_version: 2.6.4',
        'locale: en',
        'check_updates_when: never',
        'default_stylesheet_settings:',
        `\texport_scale_selection: ${choice + 3}`,
        ''
    ].join('\n'));
    return directory;
}

/**
 * Exports every card of the set to <imageDirectory>/<card notes>.png, each
 * with a .labels.json beside it. @returns {Promise<{stdout, stderr}>}
 */
export async function exportImages({ mse, home, setPath, imageDirectory, timeoutMs }) {
    await mkdir(imageDirectory, { recursive: true });
    const realHome = os.homedir();
    const env = {
        ...process.env,
        HOME: home,
        XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(realHome, '.local/share'),
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME ?? path.join(realHome, '.config'),
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? path.join(realHome, '.cache'),
        MSE_RENDER_LABELS: '1'
    };
    return run(mse, ['--export-images', setPath, path.join(imageDirectory, '{card.notes}.png')], {
        env, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024
    });
}
