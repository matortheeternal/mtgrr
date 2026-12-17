// Builds the answer key for one rendered face image: the fields a reverse
// renderer has to read off the image, in Card Magician's notation.
//
// Values come from the card YAML that was rendered, which keeps structure the
// image only implies (saga chapter numbers are drawn as icons, loyalty costs
// sit in badges). Each text field is then checked against the text the label
// recorded on the image, so a key that disagrees with what was drawn is
// flagged instead of silently trusted. Facts that only the render knows
// (whether a color indicator or rarity symbol was drawn) come from the label.
import { FOOTER_PARTS, regionTexts } from '../labels/visibleText.js';
import { setOptions } from '../project/options.js';

// @2 added preText and postText: a saga's or class's own reminder, and a saga
// creature's text below its type line. @3 added the watermark. @4 made rarity
// the card's rarity (what its footer prints: token, land, emblem, ...) and
// added raritySymbol, the rarity the set symbol is drawn in. @5 added the
// footer (the text of each part drawn) and the template options a face sets.
// @6 added a battle's defense.
export const ANSWER_KEY_SCHEMA = 'mtgrr/answer-key@6';

const PARTS = ['adventure', 'top', 'bottom'];
const SAGA_CHAPTER = /^[IVX]+(?:, [IVX]+)* [—-] /gm;
const LEVELER_MARKER = /^LEVEL \d+(?:-\d+|\+)$/m;
const RARITY_CLASS = /\brarity-([a-z]+)\b/;
// Sagas and classes print a reminder above their text: preText when the card
// sets one, else Card Magician's own (autoText). Saga creatures print
// postText below the type line.
const PRE_TEXT_REGIONS = ['SagaText:renderPreText/pre', 'ClassText/pre', 'Text:renderPreText/pre'];
const POST_TEXT_REGION = 'SagaText:renderPostText/post';
const WUBRG = 'WUBRG';
// Rarities with a set symbol color of their own; others (token, land, ...)
// draw the symbol as a common.
const SYMBOL_RARITIES = new Set(['common', 'uncommon', 'rare', 'mythic', 'special']);

// Typography Card Magician applies while drawing (curly quotes, dashes) and
// line wrapping are not differences in content.
const TYPOGRAPHY = [
    [/[“”„‟″]/g, '"'],
    [/[‘’‚′]/g, "'"],
    [/[—–−]/g, '-'],
    [/…/g, '...'],
    [/\s+/g, '']
];

export function comparable(text) {
    return TYPOGRAPHY.reduce((value, [pattern, replacement]) => {
        return value.replace(pattern, replacement);
    }, (text ?? '').normalize('NFC'));
}

// Leveler boxes draw a level's P/T after its abilities, so only the content
// is compared, not the order.
function sortedCharacters(text) {
    return [...comparable(text)].sort().join('');
}

// Card Magician markup that is not drawn as text: _emphasis_ and *strong*
// toggles. CARDNAME (~) and LEGENDNAME (@) are drawn as the card's names.
const EMPHASIS = /[_*]/g;
const CARD_NAME = /CARDNAME|~/g;
const LEGEND_NAME = /LEGENDNAME|@/g;
const SYMBOL_RUN = /(?:\{[^{}]+\})+/g;

// Card Magician draws each run of symbols in text in canonical order
// ({U}{G} as {G}{U}) unless the card keeps a custom order (SymbolConverter).
function orderSymbols(text, face, manaScribe) {
    if (face.symbolOrder === 'custom') return text;
    return text.replace(SYMBOL_RUN, run => {
        const cost = manaScribe.ActivationCost.parse(run);
        if (cost.remainingStr) return run;
        return cost.orderedSymbols.map(symbol => symbol.toString(true)).join('');
    });
}

// Templates that print bold text in capitals (an archetype card's keywords);
// the key holds it as printed.
const CAPITAL_STRONG = new Set(['magic/M20/Archetypes']);
const STRONG_SPAN = /\*([^*]*)\*/g;

function plainText(text, face, manaScribe) {
    if (!text) return null;
    const legendName = (face.name ?? '').split(',')[0];
    const shown = CAPITAL_STRONG.has(face.template)
        ? text.replace(STRONG_SPAN, (span, inner) => `*${inner.toUpperCase()}*`) : text;
    const plain = shown
        .replace(EMPHASIS, '')
        .replace(CARD_NAME, face.name ?? '')
        .replace(LEGEND_NAME, legendName);
    return orderSymbols(plain, face, manaScribe);
}

function present(value) {
    return value === undefined || value === null || value === '' ? null : String(value);
}

function typeLine(face) {
    const superType = present(face.superType);
    const subType = present(face.subType?.trim());
    if (!superType && !subType) return null;
    return subType ? `${superType ?? ''} — ${subType}`.trim() : superType;
}

function manaCost(face, manaScribe) {
    const symbols = face.manaCost?.symbols;
    if (!symbols) return null;
    const cost = manaScribe.ManaCost.parse(symbols);
    const ordered = face.symbolOrder === 'custom' ? cost.symbols : cost.orderedSymbols;
    return ordered.map(symbol => symbol.toString(true)).join('') || null;
}

function rulesKind(face) {
    if (face.template?.endsWith('/Saga') || face.template?.endsWith('/SagaCreature')) return 'saga';
    if (LEVELER_MARKER.test(face.rulesText ?? '')) return 'leveler';
    return 'plain';
}

// Every key lists every field, null when the card has none, so a missing
// field and an empty one cannot be confused.
function partFields(face, manaScribe) {
    return {
        name: present(face.name),
        manaCost: manaCost(face, manaScribe),
        typeLine: typeLine(face),
        rulesText: plainText(present(face.rulesText), face, manaScribe),
        flavorText: plainText(present(face.flavorText), face, manaScribe),
        power: face.showPT ? present(face.power) : null,
        toughness: face.showPT ? present(face.toughness) : null,
        loyalty: present(face.loyalty),
        defense: present(face.defense)
    };
}

// Region keys in the label for one part of the face ('' for the face itself).
function regionsFor(prefix, kind) {
    const text = kind === 'saga' ? 'SagaText' : 'Text';
    return {
        name: `${prefix}Name`,
        manaCost: `${prefix}Cost`,
        typeLine: `${prefix}Type`,
        rulesText: [`${prefix}${text}/rules`, `${prefix}ClassText/rules`],
        flavorText: `${prefix}${text}/flavor`,
        pt: `${prefix}PT:renderPT`,
        loyalty: `${prefix}Loyalty`,
        defense: `${prefix}Defense`
    };
}

class Checker {
    mismatches = [];
    consumed = new Set();

    constructor(visible) {
        this.visible = visible;
    }

    take(keys) {
        for (const key of [keys].flat()) {
            if (Object.hasOwn(this.visible, key)) {
                this.consumed.add(key);
                return this.visible[key];
            }
        }
        return null;
    }

    // Fields some templates print in capitals (an archetype card's name)
    // match their capitals; the key then holds them as printed.
    uppercased = new Set();

    compare(field, expected, keys, normalize = comparable) {
        const seen = this.take(keys);
        if (normalize(expected) === normalize(seen)) return;
        if (expected && seen && seen === seen.toUpperCase() && normalize(expected).toUpperCase() === normalize(seen)) {
            this.uppercased.add(field);
            return;
        }
        this.mismatches.push({ field, expected: expected ?? null, visible: seen });
    }

    unconsumed(ignore) {
        return Object.keys(this.visible).filter(key => !this.consumed.has(key) && !ignore.test(key));
    }
}

// Chapter numbers are drawn as one icon each, without the comma and dash.
function expectedRules(fields, kind) {
    if (kind !== 'saga') return fields.rulesText;
    return fields.rulesText?.replace(SAGA_CHAPTER, prefix => `${prefix.match(/[IVX]+/g).join(' ')} `) ?? null;
}

function checkPart(checker, fields, prefix, kind) {
    const regions = regionsFor(prefix, kind);
    checker.compare(`${prefix}name`, fields.name, regions.name);
    checker.compare(`${prefix}manaCost`, fields.manaCost, regions.manaCost, value => value ?? '');
    checker.compare(`${prefix}typeLine`, fields.typeLine, regions.typeLine);
    checker.compare(`${prefix}rulesText`, expectedRules(fields, kind), regions.rulesText,
        kind === 'leveler' ? sortedCharacters : comparable);
    checker.compare(`${prefix}flavorText`, fields.flavorText, regions.flavorText);
    const pt = fields.power || fields.toughness ? `${fields.power ?? ''}/${fields.toughness ?? ''}` : null;
    checker.compare(`${prefix}pt`, pt, regions.pt);
    checker.compare(`${prefix}loyalty`, fields.loyalty ?? null, regions.loyalty);
    checker.compare(`${prefix}defense`, fields.defense ?? null, regions.defense);
}

function drawnModules(label) {
    const modules = new Map();
    for (const image of label.images) {
        const source = label.sources[image.source];
        if (source?.module && !source.subcard) modules.set(source.module, source);
    }
    return modules;
}

function drawnRarity(label) {
    for (const source of label.sources) {
        if (source?.module !== 'Rarity') continue;
        const match = source.path.join(' ').match(RARITY_CLASS);
        if (match) return match[1];
    }
    return null;
}

// The footer as drawn, by part (rarity, number, setLanguage, ...): what a
// reader sees there, including Card Magician's automatic collector number and
// the project's defaults, which the card YAML does not hold.
function footerText(visible) {
    const footer = {};
    for (const [key, text] of Object.entries(visible)) {
        const part = key.match(/^Footer:\w+\/(\w+)$/)?.[1];
        if (part && FOOTER_PARTS.includes(part) && text) footer[part] = text;
    }
    return footer;
}

function colorIndicator(face, drawn) {
    if (!drawn.has('ColorIndicator')) return null;
    const colors = (face.colorOverride ?? []).map(color => color.toUpperCase());
    return colors.length ? colors.sort((a, b) => WUBRG.indexOf(a) - WUBRG.indexOf(b)) : null;
}

const FACE_SYMBOL_FAMILY = [[/^modal_/, 'modal'], [/./, 'transform']];

function layoutOf(design, face) {
    if (design.layout === 'double-faced') {
        return FACE_SYMBOL_FAMILY.find(([pattern]) => pattern.test(face.faceSymbol ?? ''))?.[1] ?? 'transform';
    }
    if (design.layout === 'split' && face.template?.endsWith('/Room')) return 'room';
    return design.layout;
}

// Regions that hold no answer-key field: the footer's collector line, and
// text the hint bar and P/T notch repeat from the other face.
const NOT_FIELDS = /^(Footer:|Flag\/|PT:renderNotchPT$)/;

/**
 * @param {object} options
 * @param {object} options.label - The render label of the face image.
 * @param {object} options.card - The card YAML the image was rendered from.
 * @param {{id: string, layout: string}} options.design
 * @param {object} options.manaScribe - Card Magician's mana-scribe module.
 */
export function answerKey({ label, card, design, manaScribe }) {
    const faceKey = label.card.faceKey;
    const face = card[faceKey];
    const visible = regionTexts(label);
    const checker = new Checker(visible);
    const kind = rulesKind(face);
    const parts = PARTS.filter(part => face[part]);
    const drawn = drawnModules(label);

    const fields = {
        ...partFields(face, manaScribe),
        preText: plainText(present(face.preText), face, manaScribe),
        postText: plainText(present(face.postText), face, manaScribe),
        colorIndicator: colorIndicator(face, drawn),
        // The rarity field defaults to common; templates that set one set it.
        rarity: present(face.rarity) ?? 'common',
        raritySymbol: drawn.has('Rarity') ? drawnRarity(label) : null,
        watermark: drawn.has('Watermark') ? present(face.watermark) : null
    };
    checkPart(checker, fields, '', kind);
    if (fields.preText) checker.compare('preText', fields.preText, PRE_TEXT_REGIONS);
    checker.compare('postText', fields.postText, POST_TEXT_REGION);
    if (Boolean(present(face.watermark)) !== drawn.has('Watermark'))
        checker.mismatches.push({ field: 'watermark', expected: present(face.watermark), visible: drawn.has('Watermark') });
    if (fields.raritySymbol && SYMBOL_RARITIES.has(fields.rarity) && fields.raritySymbol !== fields.rarity)
        checker.mismatches.push({ field: 'raritySymbol', expected: fields.rarity, visible: fields.raritySymbol });
    const footer = footerText(visible);
    const rarityCharacter = fields.rarity.slice(0, 1).toUpperCase();
    if (footer.rarity && footer.rarity !== rarityCharacter)
        checker.mismatches.push({ field: 'footer.rarity', expected: rarityCharacter, visible: footer.rarity });

    const partKeys = {};
    for (const part of parts) {
        partKeys[part] = partFields(face[part], manaScribe);
        checkPart(checker, partKeys[part], `${part}.`, rulesKind(face[part]));
    }
    // Text Card Magician writes on its own: saga and class reminders when the
    // card sets none, and the Room reminder when it gives no shared text.
    const autoText = Object.fromEntries(Object.entries(visible)
        .filter(([key]) => key.endsWith('/pre') && !checker.consumed.has(key)));
    const shared = {};
    for (const [field, region] of [['fuseText', 'FuseText/rules'], ['roomText', 'RoomText/rules']]) {
        if (present(face[field])) {
            shared[field] = plainText(present(face[field]), face, manaScribe);
            checker.compare(field, shared[field], region);
        } else if (Object.hasOwn(visible, region)) {
            autoText[region] = visible[region];
        }
    }
    for (const key of Object.keys(autoText)) checker.consumed.add(key);
    const hints = {
        hintBar: visible['Flag/left'] || visible['Flag/right']
            ? { left: visible['Flag/left'] ?? null, right: visible['Flag/right'] ?? null } : undefined,
        notchPT: visible['PT:renderNotchPT']
    };
    for (const field of checker.uppercased) {
        const [part, name] = field.includes('.') ? field.split('.') : [null, field];
        const target = part ? partKeys[part] : fields;
        if (target && typeof target[name] === 'string') target[name] = target[name].toUpperCase();
    }
    const unexpected = checker.unconsumed(NOT_FIELDS);
    for (const key of unexpected) checker.mismatches.push({ field: key, expected: null, visible: visible[key] });

    return {
        schema: ANSWER_KEY_SCHEMA,
        image: label.image.file,
        card: label.card.baseName,
        face: faceKey,
        design: design.id,
        layout: layoutOf(design, face),
        template: label.card.template,
        faceSymbol: face.faceSymbol ?? null,
        options: setOptions(face),
        fields,
        footer,
        ...(parts.length ? { parts: partKeys } : {}),
        ...(Object.keys(shared).length ? { shared } : {}),
        ...(Object.keys(autoText).length ? { autoText } : {}),
        ...(hints.hintBar || hints.notchPT ? { hints } : {}),
        check: { ok: checker.mismatches.length === 0, mismatches: checker.mismatches }
    };
}
