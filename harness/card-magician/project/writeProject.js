// Writes a Card Magician project folder: a .cmproj file plus one YAML file
// and one art file per card, in the layout Card Magician saves projects in.
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ART_SUFFIXES, artImageField } from './art.js';

export const PROJECT_FILE = 'MTGRR.cmproj';
const SYMBOL_FILE = 'symbol.svg';

function projectData(exportConfig) {
    return {
        game: 'magic',
        version: 1,
        title: 'MTGRR harness',
        author: '',
        description: '',
        illustrator: '',
        legalText: '',
        setCode: '',
        language: 'EN',
        collectorNumberFormat: 'cardCodes',
        rarityOrder: 'before',
        exportInfo: {},
        export: {
            CardSheetExporter: { columns: '1', rows: '1', backFaceMode: 'adjacent', leaveLastEmpty: false },
            MtgrrLabelExporter: exportConfig
        }
    };
}

// Copies the art for one slot and sets the slot's image field, e.g.
// "front.top.artImage" sets card.front.top.artImage.
async function writeArt(cardsDirectory, entry, card, slot, artPath) {
    if (!Object.hasOwn(ART_SUFFIXES, slot)) throw new Error(`Unknown art slot: ${slot}`);
    const artFile = `${entry.baseName}${ART_SUFFIXES[slot]}${path.extname(artPath).toLowerCase()}`;
    await copyFile(artPath, path.join(cardsDirectory, artFile));
    const keys = slot.split('.');
    const parent = keys.slice(0, -1).reduce((object, key) => object[key], card);
    if (!parent) throw new Error(`${entry.baseName} has no ${slot}`);
    parent[keys.at(-1)] = await artImageField(artPath);
}

// A card's set symbol rides along in the card YAML; the label exporter makes
// it the project's symbol while the card renders.
async function writeCard(cardsDirectory, entry, sequence) {
    const card = { ...structuredClone(entry.card), notes: '', tags: [], sequence };
    if (entry.symbol) card.mtgrr = { symbolId: entry.symbol.id, symbol: entry.symbol.svg };
    for (const [slot, artPath] of Object.entries(entry.art))
        await writeArt(cardsDirectory, entry, card, slot, artPath);
    await writeFile(path.join(cardsDirectory, `${entry.baseName}.yml`), YAML.stringify(card));
}

export async function writeProject(directory, entries, exportConfig) {
    const cardsDirectory = path.join(directory, 'cards');
    await mkdir(cardsDirectory, { recursive: true });
    await writeFile(path.join(directory, PROJECT_FILE), YAML.stringify(projectData(exportConfig)));
    const symbol = entries.find(entry => entry.symbol)?.symbol;
    if (symbol) await writeFile(path.join(directory, SYMBOL_FILE), symbol.svg);
    for (const [sequence, entry] of entries.entries())
        await writeCard(cardsDirectory, entry, sequence);
    return path.join(directory, PROJECT_FILE);
}
