// Writes a Card Magician project folder: a .cmproj file plus one YAML file
// and one art file per card, in the layout Card Magician saves projects in.
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { ART_SUFFIXES, artImageField } from '../../designs/art.js';

export const PROJECT_FILE = 'MTGRR.cmproj';
const SYMBOL_FILE = 'symbol.svg';

function projectData(exportConfig) {
    return {
        game: 'magic',
        // Version 1 projects predate stamps, and Card Magician leaves them
        // unstamped.
        version: 2,
        title: 'MTGRR harness',
        author: '',
        description: '',
        illustrator: '',
        legalText: '',
        setCode: '',
        language: 'EN',
        collectorNumberFormat: 'cardCodes',
        rarityOrder: 'before',
        stampBehavior: 'raresHolo',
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

// A card's set symbol and project settings (where the footer puts the rarity)
// ride along in the card YAML; the label exporter applies them to the
// project while the card renders.
async function writeCard(cardsDirectory, entry, sequence) {
    const card = { ...structuredClone(entry.card), notes: '', tags: [], sequence };
    const mtgrr = {
        ...(entry.symbol ? { symbolId: entry.symbol.id, symbol: entry.symbol.svg } : {}),
        ...(entry.project && Object.keys(entry.project).length ? { project: entry.project } : {})
    };
    if (Object.keys(mtgrr).length) card.mtgrr = mtgrr;
    for (const [slot, artPath] of Object.entries(entry.art))
        await writeArt(cardsDirectory, entry, card, slot, artPath);
    await writeFile(path.join(cardsDirectory, `${entry.baseName}.yml`), YAML.stringify(card));
}

// A border in any color is a custom border color of the project
// (custom/borderColors/<id>.yml), which cards name by id, as Card Magician
// saves them. (A card YAML with the color itself is a legacy file that Card
// Magician converts on load.)
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const BORDER_COLORS = path.join('custom', 'borderColors');

export function borderColorId(color) {
    return `mtgrr-${color.slice(1).toLowerCase()}`;
}

function faces(card) {
    return [card.front, card.back].filter(Boolean);
}

async function writeBorderColors(directory, entries) {
    const colors = new Set(entries.flatMap(entry => faces(entry.card))
        .map(face => face.borderColor).filter(color => HEX_COLOR.test(color ?? '')));
    if (!colors.size) return;
    await mkdir(path.join(directory, BORDER_COLORS), { recursive: true });
    for (const color of colors) {
        await writeFile(path.join(directory, BORDER_COLORS, `${borderColorId(color)}.yml`),
            YAML.stringify({ color: color.toLowerCase() }));
    }
}

function withBorderColorIds(card) {
    const copy = structuredClone(card);
    for (const face of faces(copy))
        if (HEX_COLOR.test(face.borderColor ?? '')) face.borderColor = borderColorId(face.borderColor);
    return copy;
}

export async function writeProject(directory, entries, exportConfig) {
    const cardsDirectory = path.join(directory, 'cards');
    await mkdir(cardsDirectory, { recursive: true });
    await writeFile(path.join(directory, PROJECT_FILE), YAML.stringify(projectData(exportConfig)));
    const symbol = entries.find(entry => entry.symbol)?.symbol;
    if (symbol) await writeFile(path.join(directory, SYMBOL_FILE), symbol.svg);
    await writeBorderColors(directory, entries);
    for (const [sequence, entry] of entries.entries())
        await writeCard(cardsDirectory, { ...entry, card: withBorderColorIds(entry.card) }, sequence);
    return path.join(directory, PROJECT_FILE);
}
