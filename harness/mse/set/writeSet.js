// Writes cards as a Magic Set Editor set: a package directory holding the
// "set" file and the art it refers to. MSE reads a package directory as it
// reads a zipped .mse-set.
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MSE_VERSION = '2.6.0';

/** The version of an installed MSE package ("magic.mse-game", ...). */
export async function packageVersion(mseData, name) {
    const file = name.endsWith('.mse-game') ? 'game' : 'style';
    const text = await readFile(path.join(mseData, 'data', name, file), 'utf8');
    const version = text.match(/^version:\s*(\S+)/m)?.[1];
    if (!version) throw new Error(`No version in ${name}`);
    return version;
}

// MSE's file format: "key: value" lines indented by tabs. A value with a line
// break, or that starts with a space, goes on indented lines after "key:".
function writeValue(lines, indent, key, value) {
    const tabs = '\t'.repeat(indent);
    if (value && typeof value === 'object') {
        lines.push(`${tabs}${key}:`);
        for (const [name, child] of Object.entries(value)) writeValue(lines, indent + 1, name, child);
        return;
    }
    const text = String(value ?? '');
    if (text.includes('\n') || /^\s/.test(text)) {
        lines.push(`${tabs}${key}:`);
        for (const line of text.split('\n')) lines.push(`${tabs}\t${line}`);
    } else {
        lines.push(`${tabs}${key}: ${text}`.trimEnd());
    }
}

// Cards carry their stylesheet's installed version, as MSE saves them, so no
// "update cards script" for older cards rewrites them on loading.
export function setFile(cards, { stylesheet, versions, info = {} }) {
    const lines = [];
    writeValue(lines, 0, 'mse_version', MSE_VERSION);
    writeValue(lines, 0, 'game', 'magic');
    writeValue(lines, 0, 'game_version', versions.game);
    writeValue(lines, 0, 'stylesheet', stylesheet);
    writeValue(lines, 0, 'stylesheet_version', versions[stylesheet]);
    // No reminder text is added: the designs' text is drawn as written.
    writeValue(lines, 0, 'set_info', { ...info, automatic_reminder_text: '' });
    for (const card of cards) {
        const value = { stylesheet: card.stylesheet, stylesheet_version: versions[card.stylesheet] };
        if (card.styling) Object.assign(value, { has_styling: 'true', styling_data: card.styling });
        Object.assign(value, { notes: card.notes ?? '', ...card.fields });
        writeValue(lines, 0, 'card', value);
    }
    return '﻿' + lines.join('\n') + '\n';
}

/**
 * Writes <directory>/<name>.mse-set. Each card's `art` file is linked into
 * the package and named in its image field. `versions` has the game's
 * version (`game`) and each stylesheet's.
 * @returns {Promise<string>} the package path
 */
export async function writeSet(directory, name, cards, versions, info = {}) {
    const packagePath = path.join(directory, `${name}.mse-set`);
    await rm(packagePath, { recursive: true, force: true });
    await mkdir(packagePath, { recursive: true });
    const written = [];
    for (const [index, card] of cards.entries()) {
        const fields = { ...card.fields };
        if (card.art) {
            const file = `image${index + 1}${path.extname(card.art).toLowerCase()}`;
            await symlink(path.resolve(card.art), path.join(packagePath, file));
            fields.image = file;
        }
        written.push({ ...card, fields });
    }
    const stylesheet = cards[0]?.stylesheet ?? 'm15-altered';
    await writeFile(path.join(packagePath, 'set'), setFile(written, { stylesheet, versions, info }));
    return packagePath;
}
