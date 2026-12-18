// Runs Magic Set Editor to export a set's card images, with render labels.
//
// MSE keeps its settings, including the export zoom, in ~/.magicseteditor,
// and rewrites them on exit. Each run gets a home of its own: its settings
// file, and links to the installed data packages and resources. Fonts still
// come from the user's font directories, except any TrueType font whose hhea
// ascent is 0 (such as MATRIX.TTF, which breaks FreeType/Pango line layout on
// Linux): a patched copy is placed in <home>/fonts and wired in via
// FONTCONFIG_FILE without modifying the user's installed fonts.
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Export scale choices (Settings::scale_choices) start at selection 3.
const SCALE_CHOICES = [50, 66, 75, 80, 100, 120, 125, 150, 175, 200];

function ttfChecksum(buffer, offset, length) {
    let sum = 0;
    const padded = (length + 3) & ~3;
    for (let i = 0; i < padded; i += 4) {
        const pos = offset + i;
        let word = 0;
        for (let b = 0; b < 4; b++) word = (word * 256) + (pos + b < buffer.length ? buffer[pos + b] : 0);
        sum = (sum + word) >>> 0;
    }
    return sum;
}

/**
 * If `buffer` is a TrueType font whose `hhea` ascent is <= 0 (so FreeType /
 * Pango places the baseline at the top of the box and clips off the glyphs)
 * while its `OS/2` table has valid ascent/descent metrics, returns a copy with
 * `hhea` filled from `OS/2` and checksums updated. Otherwise returns `null`.
 */
export function patchZeroAscentTtf(buffer) {
    if (buffer.length < 12) return null;
    const sfnt = buffer.readUInt32BE(0);
    if (sfnt !== 0x00010000 && sfnt !== 0x74727565) return null;
    const numTables = buffer.readUInt16BE(4);
    const tables = {};
    for (let i = 0; i < numTables; i++) {
        const dirOffset = 12 + i * 16;
        if (dirOffset + 16 > buffer.length) return null;
        const tag = buffer.toString('ascii', dirOffset, dirOffset + 4);
        tables[tag] = {
            dirOffset,
            offset: buffer.readUInt32BE(dirOffset + 8),
            length: buffer.readUInt32BE(dirOffset + 12)
        };
    }
    const { hhea, 'OS/2': os2, head } = tables;
    if (!hhea || !os2 || !head || hhea.length < 10 || os2.length < 78 || head.length < 12) return null;
    if (buffer.readInt16BE(hhea.offset + 4) > 0) return null;

    const winAscent = buffer.readUInt16BE(os2.offset + 74);
    const winDescent = buffer.readUInt16BE(os2.offset + 76);
    const typoAscent = buffer.readInt16BE(os2.offset + 68);
    const typoDescent = buffer.readInt16BE(os2.offset + 70);
    const typoGap = buffer.readInt16BE(os2.offset + 72);
    const ascent = winAscent > 0 ? winAscent : typoAscent;
    const descent = winAscent > 0 ? -winDescent : typoDescent;
    const lineGap = winAscent > 0 ? 0 : typoGap;
    if (ascent <= 0) return null;

    const patched = Buffer.from(buffer);
    patched.writeInt16BE(ascent, hhea.offset + 4);
    patched.writeInt16BE(descent, hhea.offset + 6);
    patched.writeInt16BE(lineGap, hhea.offset + 8);
    patched.writeUInt32BE(ttfChecksum(patched, hhea.offset, hhea.length), hhea.dirOffset + 4);
    patched.writeUInt32BE(0, head.offset + 8);
    patched.writeUInt32BE((0xB1B0AFBA - ttfChecksum(patched, 0, patched.length)) >>> 0, head.offset + 8);
    return patched;
}

function escapeXml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Fonts that MSE styles request which are known to ship with zero hhea ascent
// in common Magic font packs (breaking FreeType/Pango on Linux).
const CHECK_FONTS = ['Matrix', 'MatrixBold'];

async function prepareFontOverrides(directory) {
    const rejected = [];
    const fontsDir = path.join(directory, 'fonts');
    for (const family of CHECK_FONTS) {
        const fontPath = await run('fc-match', ['--format=%{file}', family])
            .then(({ stdout }) => stdout.trim())
            .catch(() => '');
        if (!fontPath || rejected.includes(fontPath)) continue;
        const original = await readFile(fontPath).catch(() => null);
        if (!original) continue;
        const patched = patchZeroAscentTtf(original);
        if (!patched) continue;
        await mkdir(fontsDir, { recursive: true });
        await writeFile(path.join(fontsDir, path.basename(fontPath)), patched);
        rejected.push(fontPath);
    }
    if (!rejected.length) return;
    const globs = rejected.map(file => `      <glob>${escapeXml(file)}</glob>`).join('\n');
    await writeFile(path.join(directory, 'fonts.conf'), [
        '<?xml version="1.0"?>',
        '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
        '<fontconfig>',
        '  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>',
        `  <dir>${escapeXml(fontsDir)}</dir>`,
        '  <selectfont>',
        '    <rejectfont>',
        globs,
        '    </rejectfont>',
        '  </selectfont>',
        '</fontconfig>',
        ''
    ].join('\n'));
}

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
    await prepareFontOverrides(directory);
    return directory;
}

/**
 * Exports every card of the set to <imageDirectory>/<card notes>.png, each
 * with a .labels.json beside it. @returns {Promise<{stdout, stderr}>}
 */
export async function exportImages({ mse, home, setPath, imageDirectory, timeoutMs }) {
    await mkdir(imageDirectory, { recursive: true });
    const realHome = os.homedir();
    const fontsConf = path.join(home, 'fonts.conf');
    const hasFontsConf = await access(fontsConf).then(() => true, () => false);
    const env = {
        ...process.env,
        HOME: home,
        XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(realHome, '.local/share'),
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME ?? path.join(realHome, '.config'),
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? path.join(realHome, '.cache'),
        ...(hasFontsConf ? { FONTCONFIG_FILE: fontsConf } : {}),
        MSE_RENDER_LABELS: '1'
    };
    return run(mse, ['--export-images', setPath, path.join(imageDirectory, '{card.notes}.png')], {
        env, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024
    });
}
