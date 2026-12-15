// Builds the extensions folder the harness runs Card Magician with: a copy of
// Card Magician's own extensions plus the MTGRR label exporter. Card Magician's
// resource server only serves files that resolve inside this folder, so the
// files are copied rather than symlinked.
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXCLUDED = new Set(['.tests', 'node_modules']);
const EXPORTER = 'MtgrrLabelExporter';
const exporterSource = fileURLToPath(new URL(`../extension/${EXPORTER}`, import.meta.url));

function included(source) {
    return !EXCLUDED.has(path.basename(source));
}

export async function prepareExtensions(cardMagicianRoot, target) {
    await rm(target, { recursive: true, force: true });
    await cp(path.join(cardMagicianRoot, 'extensions'), target, {
        recursive: true, filter: included
    });
    await cp(exporterSource, path.join(target, 'exporters', EXPORTER), { recursive: true });
    return target;
}
