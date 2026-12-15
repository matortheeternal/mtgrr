#!/usr/bin/env node
// Prints the visible text of each module in one or more render labels.
//   node harness/card-magician/labels/show.js path/to/label.json ...
import { readFile } from 'node:fs/promises';
import { moduleTexts } from './visibleText.js';

for (const file of process.argv.slice(2)) {
    const label = JSON.parse(await readFile(file, 'utf8'));
    console.log(`== ${label.card.baseName} (${label.card.template}, ${label.card.faceKey})`);
    for (const [module, text] of Object.entries(moduleTexts(label)))
        console.log(`[${module}]\n${text}`);
}
