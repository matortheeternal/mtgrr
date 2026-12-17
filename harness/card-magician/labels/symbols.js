// Maps Card Magician symbol image assets back to symbol notation.
// Asset paths follow extensions/games/magic/src/domain/symbols/symbolToHTML.js:
// flat symbols in text and M15 costs, tall (shadowed) ones in Classic costs,
// PNG before Card Magician's HD assets and WebP since.

const SYMBOL_ASSET = /symbols\/[^/]+\/([a-z0-9]+)\/([a-z0-9]+)\.(?:png|webp)$/;

const COLORS = 'WUBRG';

// Asset names list a hybrid's halves in WUBRG order ("wg"), but symbols are
// written starting from the color the other one follows on the color wheel:
// {G/W}, {R/W}.
export function hybrid(key) {
    const halves = key.toUpperCase().split('');
    if (halves.length === 2 && halves.every(half => COLORS.includes(half))) {
        const [first, second] = halves.map(half => COLORS.indexOf(half));
        if ((second - first + 5) % 5 > 2) halves.reverse();
    }
    return `{${halves.join('/')}}`;
}

const FOLDERS = {
    single: key => `{${key.toUpperCase()}}`,
    num: key => `{${key.toUpperCase()}}`,
    tap: key => `{${key.toUpperCase()}}`,
    phyrexian: key => `{H/${key.toUpperCase()}}`,
    hybrid2: hybrid,
    hybrid3: hybrid,
    hybrid4: hybrid,
    hybrid5: hybrid,
    half: key => `{HALF/${key.toUpperCase()}}`
};

export function symbolFromAsset(src) {
    const match = src.match(SYMBOL_ASSET);
    if (!match) return null;
    const [, folder, key] = match;
    return FOLDERS[folder]?.(key) ?? `{?${folder}/${key}}`;
}
