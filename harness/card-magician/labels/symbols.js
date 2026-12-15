// Maps Card Magician symbol image assets back to symbol notation.
// Asset paths follow extensions/games/magic/src/domain/symbols/symbolToHTML.js.

const SYMBOL_ASSET = /symbols\/[^/]+\/([a-z0-9]+)\/([a-z0-9]+)\.png$/;

function hybrid(key) {
    return `{${key.toUpperCase().split('').join('/')}}`;
}

const FOLDERS = {
    single: key => `{${key.toUpperCase()}}`,
    num: key => `{${key.toUpperCase()}}`,
    tap: key => `{${key.toUpperCase()}}`,
    phyrexian: key => `{H/${key.toUpperCase()}}`,
    hybrid2: hybrid,
    hybrid3: hybrid,
    hybrid5: hybrid,
    half: key => `{HALF/${key.toUpperCase()}}`
};

export function symbolFromAsset(src) {
    const match = src.match(SYMBOL_ASSET);
    if (!match) return null;
    const [, folder, key] = match;
    return FOLDERS[folder]?.(key) ?? `{?${folder}/${key}}`;
}
