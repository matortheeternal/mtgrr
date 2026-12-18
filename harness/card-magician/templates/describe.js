#!/usr/bin/env node
// Writes the option fields of each Card Magician template (its parts'
// createOptions, as the Options panel shows them) to templateOptions.json,
// for project/options.js to sample from.
//
//   node harness/card-magician/templates/describe.js [--card-magician <root>]
//
// The card parts are imported in Node with stand-ins for the browser globals
// they use at definition time (CardMagicianModule, localize, activeGame), so
// no app needs to run. Choices computed at render time ("auto") keep only
// their id.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
    options: {
        'card-magician': { type: 'string', default: path.join(os.homedir(), 'git/card-magician') },
        out: { type: 'string', default: path.join(import.meta.dirname, 'templateOptions.json') }
    }
});
const root = path.resolve(values['card-magician']);

class CardMagicianModule {
    static createFields() { return []; }
    static createOptions() { return []; }
}
const text = (strings, ...parts) => strings.reduce((all, string, index) => all + string + (parts[index] ?? ''), '');
Object.assign(globalThis, {
    CardMagicianModule,
    localize: () => text,
    changed: () => {},
    createReporter: () => () => {},
    log: () => ({ warn() {}, error() {}, info() {} })
});
// The app's String/Array/Object helpers (toTitleCase, ...), which parts use
// when they build their options.
await import(pathToFileURL(path.join(root, 'src/shared/prototypeExtensions.js')));

// Anything the parts read from the game at import time (mana-scribe, text
// structures) is a stand-in that accepts every use.
function standIn() {
    return new Proxy(function () {}, {
        get: (target, key) => (key === Symbol.toPrimitive ? () => '' : standIn()),
        apply: () => standIn(),
        construct: () => standIn()
    });
}

// The game's border color presets (BorderColors.js); projects can add custom ones.
const BORDER_COLORS = ['black', 'white', 'silver', 'gold'].map(id => ({ id, name: id }));
const game = { borderColors: { options: BORDER_COLORS, autoPresetId: () => 'black' } };
globalThis.activeGame = new Proxy(game, { get: (target, key) => (key in target ? target[key] : standIn()) });

function choice(option) {
    if (option.separator) return null;
    if (option.items) return { group: option.name, items: option.items.map(choice).filter(Boolean) };
    return { id: option.id, ...(option.compute ? { computed: true } : {}) };
}

function describeField(field) {
    const described = { id: field.id, type: field.type ?? 'text' };
    if (field.options) described.choices = field.options.map(choice).filter(Boolean);
    for (const key of ['default', 'min', 'max', 'step']) if (field[key] !== undefined) described[key] = field[key];
    return described;
}

async function moduleClass(part) {
    const file = path.join(root, 'extensions/cardparts', part, 'main.js');
    return (await import(pathToFileURL(file))).default;
}

async function templates() {
    const base = path.join(root, 'extensions/templates');
    const found = [];
    for (const game of await readdir(base, { withFileTypes: true })) {
        if (!game.isDirectory()) continue;
        for (const family of await readdir(path.join(base, game.name), { withFileTypes: true })) {
            if (!family.isDirectory()) continue;
            for (const name of await readdir(path.join(base, game.name, family.name), { withFileTypes: true })) {
                const file = path.join(base, game.name, family.name, name.name, 'template.json');
                try { found.push({ definition: JSON.parse(await readFile(file, 'utf8')), folder: path.dirname(file) }); } catch { /* not a template */ }
            }
        }
    }
    return found;
}

const commit = (await import('node:child_process')).execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim();
const result = { cardMagicianCommit: commit, templates: {} };
const failures = [];
for (const { definition, folder } of await templates()) {
    const shown = new Set([...(await readFile(path.join(folder, 'options.html'), 'utf8').catch(() => ''))
        .matchAll(/field-id="([^"]+)"/g)].map(match => match[1]));
    const parts = [...(definition.card ?? []), ...Object.values(definition.subcards ?? {}).flat()];
    const fields = new Map();
    for (const part of parts) {
        try {
            const Module = await moduleClass(part);
            for (const field of Module.createOptions() ?? []) if (field.id && !fields.has(field.id)) fields.set(field.id, describeField(field));
        } catch (error) {
            failures.push(`${definition.id} ${part}: ${error.message.split('\n')[0]}`);
        }
    }
    const form = [...(await readFile(path.join(folder, 'form.html'), 'utf8').catch(() => ''))
        .matchAll(/field-id="([^"]+)"/g)].map(match => match[1]);
    result.templates[definition.id] = {
        fieldValues: definition.fieldValues ?? {},
        form: [...new Set(form)],
        options: [...fields.values()].filter(field => shown.has(field.id))
    };
}
await writeFile(values.out, JSON.stringify(result, null, 2) + '\n');
console.log(`${Object.keys(result.templates).length} templates written to ${values.out}`);
for (const failure of failures) console.log(`  failed: ${failure}`);
