// Converts EggHub designs into Card Magician card data, in the template a
// Card Magician user would pick first: M15 for cards, M20 for emblems and
// helper cards (reminders, draft archetypes). templates.js restyles the
// result into the other templates; the MSE and Card Conjurer harnesses start
// from it too.
//
// Each layout is a strategy: the first one whose `matches` accepts the EggHub
// card converts it. A design that cannot be represented faithfully is rejected
// with a reason, so the run manifest can report what was skipped and why.
//
// Strategies build faces with the face converters below (main, walker, saga)
// and list the art slots the card needs (see project/art.js).
import {
    convertFlavorText, convertRulesText, hasMarkupCharacters,
    splitPowerToughness, splitTypeLine
} from './text.js';
import { readFace } from './egghub.js';
import { anyNonLatin } from './script.js';

const RARITIES = {
    common: 'common',
    uncommon: 'uncommon',
    rare: 'rare',
    mythic: 'mythic',
    'mythic rare': 'mythic',
    special: 'special',
    masterpiece: 'special',
    basic: 'common'
};

const FALLBACK_RARITIES = ['common', 'uncommon', 'rare', 'mythic'];
const COLOR_LETTERS = /[WUBRG]/g;

// EggHub writes loyalty abilities as "[+1]: ...". Card Magician's Walker
// template reads "+1: ..." at the start of a line.
const LOYALTY_ABILITY = /^\[([+−-]?)(\d+|X)\]:\s*/gm;
// The Walker template's normal text box fits about four loyalty abilities.
// Walkers with more, or with many paragraphs, use its tall text box; ones that
// overflow even that are flagged when rendered.
const TALL_WALKER_ABILITIES = 5;
const TALL_WALKER_PARAGRAPHS = 6;
const CONVERTED_LOYALTY_ABILITY = /^[+−]?(?:\d+|X): /;
const SACRIFICE_AFTER = /Sacrifice after ([IVX]+)\b/i;
const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const CHAPTER_PREFIX = /^[IVX]+(?:, [IVX]+)* [—-] /;
const BBCODE_TAG = /\[\/?[ib]\]/g;

// Class levels: EggHub has "{2}{U}: Level 2" (sometimes without the colon);
// Card Magician's ClassText reads "{2}{U}: Level 2".
const CLASS_LEVEL = /^\s*((?:\{[^{}]+\})+)\s*:?\s*(Level\s+\d+)\s*$/i;

// Sagas and Classes print a reminder above their text, which Card Magician
// writes itself unless the card's preText says otherwise. A design's own
// reminder (a first line in parentheses) is kept as preText only when it
// differs from the one Card Magician would write.
const REMINDER_LINE = /^\(.*\)$/;
const SAGA_PRE_TEXT = lastChapter => '(As this Saga enters and after your draw step, add a lore counter. '
    + `Sacrifice after ${lastChapter}.)`;
const CLASS_PRE_TEXT = '(Gain the next level as a sorcery to add its ability.)';
// EggHub sagas put text that follows the chapters (such as a saga creature's
// other abilities) after a "---" line. Card Magician prints it as postText,
// below the type line, but only on saga creatures: the Saga template has no
// place for it.
const POST_TEXT_BREAK = /^-{3,}$/;

function sameText(a, b) {
    const plain = text => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '-')
        .replace(/\s+/g, ' ').trim();
    return plain(a) === plain(b);
}

// The highest chapter number in Card Magician saga text ("I, II — ...").
function lastChapter(chapters) {
    const numbers = chapters.flatMap(line => line.match(CHAPTER_PREFIX)?.[0].match(/[IVX]+/g) ?? []);
    return numbers.reduce((last, number) => {
        return ROMAN_NUMERALS.indexOf(number) > ROMAN_NUMERALS.indexOf(last) ? number : last;
    }, 'III');
}

// Levelers: EggHub has "[level 1-3] abilities [4/4]", with the base P/T
// ending the text before the first level. Card Magician's Main template reads
// "LEVEL 1-3", then "4/4", then the abilities.
// Designers' spacing varies ("[level 3-14 ]", "[Level 1 - 4]").
const LEVEL_MARKER = /\[\s*level\s+(\d+\s*(?:-\s*\d+|\+))\s*\]/gi;
const SINGLE_LEVEL_MARKER = /\[\s*level\s+\d+\s*\]/i;
const TRAILING_PT = /\s*\[([^\[\]\/]+\/[^\[\]\/]+)\]\s*$/;

// "6+ | ..." is Card Magician's syntax for Station abilities, so a die-roll
// table written that way would render as a Station card.
const STATION_SYNTAX = /\d+\+ \| /;

export class Rejection extends Error {
    constructor(reason) {
        super(reason);
        this.reason = reason;
    }
}

function rarityOf(card, seed) {
    const rarity = RARITIES[String(card.rarity ?? '').toLowerCase()];
    return rarity ?? FALLBACK_RARITIES[seed % FALLBACK_RARITIES.length];
}

// Card Magician takes a face's color from its mana cost. A face without one
// (a token, most back faces) gets its EggHub color as an override, which also
// shows a color indicator, as printed back faces do.
function colorOverride(color) {
    return [...new Set(color.toUpperCase().match(COLOR_LETTERS) ?? [])]
        .map(letter => letter.toLowerCase());
}

// Card Magician saves showPT with the card and does not recompute it when a
// card is loaded, so a face with P/T must say so or its P/T box is hidden.
function powerToughness(pt) {
    const fields = splitPowerToughness(pt);
    return fields.power || fields.toughness ? { ...fields, showPT: true } : fields;
}

class FaceConverter {
    constructor(symbols) {
        this.symbols = symbols;
    }

    rulesText(text, options) {
        if (hasMarkupCharacters(text)) throw new Rejection('markup-characters');
        const { text: normalized, invalid } = this.symbols.normalizeText(convertRulesText(text, options));
        if (invalid.length) throw new Rejection('text-symbols');
        if (STATION_SYNTAX.test(normalized)) throw new Rejection('station-syntax');
        return normalized;
    }

    manaCost(cost) {
        const { symbols, invalid } = this.symbols.normalizeCost(cost);
        if (invalid.length) throw new Rejection('cost-symbols');
        return { __type: 'ManaCost', symbols };
    }

    // Name, type line, text and illustrator: the fields every face has.
    textFields(face, rulesText = face.rulesText) {
        if (!face.name) throw new Rejection('missing-name');
        return {
            name: face.name,
            ...splitTypeLine(face.type),
            rulesText: this.rulesText(rulesText),
            flavorText: convertFlavorText(face.flavorText),
            illustrator: face.artist
        };
    }

    // A face with a mana cost, or a color override when it has none.
    coloredFields(face, rulesText) {
        const manaCost = this.manaCost(face.cost);
        const fields = { manaCost, ...this.textFields(face, rulesText) };
        if (!manaCost.symbols) {
            const colors = colorOverride(face.color);
            if (colors.length) fields.colorOverride = colors;
        }
        return fields;
    }

    main(face) {
        return {
            template: 'magic/M15/Main',
            ...this.coloredFields(face),
            ...powerToughness(face.pt)
        };
    }

    walker(face) {
        if (!face.specialText.trim()) throw new Rejection('walker-without-abilities');
        const text = face.specialText.replace(LOYALTY_ABILITY, (match, sign, cost) => {
            return `${sign === '-' ? '−' : sign}${cost}: `;
        });
        const paragraphs = text.split('\n').filter(line => line.trim());
        const abilities = paragraphs.filter(line => CONVERTED_LOYALTY_ABILITY.test(line)).length;
        return {
            template: 'magic/M15/Walker',
            ...this.coloredFields(face, text),
            // Planeswalkers have no flavor text, and Card Magician's Walker
            // template does not draw it (e2d70490).
            flavorText: null,
            loyalty: face.loyalty,
            otherFrameOptions: {
                tall: abilities >= TALL_WALKER_ABILITIES || paragraphs.length >= TALL_WALKER_PARAGRAPHS
            }
        };
    }

    // Splits saga text into its reminder line, chapters and post text. Card
    // Magician numbers chapters from "I — " prefixes. Most EggHub sagas drop
    // the chapter numbers (MSE keeps them in other fields); then each line is
    // one chapter, which the reminder's chapter count must confirm when it is
    // present.
    // Works on EggHub text (BBCode included); rulesText converts it later.
    sagaParts(text) {
        let lines = text.replace(/\r\n?/g, '\n').split('\n')
            .map(line => line.trim()).filter(Boolean);
        const plain = line => line.replace(BBCODE_TAG, '').trim();
        const cut = lines.findIndex(line => POST_TEXT_BREAK.test(plain(line)));
        const post = cut < 0 ? [] : lines.slice(cut + 1);
        if (cut >= 0) lines = lines.slice(0, cut);
        const reminder = lines[0] && REMINDER_LINE.test(plain(lines[0])) ? lines.shift() : null;
        const sacrificeAfter = reminder?.match(SACRIFICE_AFTER)?.[1];
        if (lines.some(line => CHAPTER_PREFIX.test(plain(line)))) {
            if (!CHAPTER_PREFIX.test(plain(lines[0]))) throw new Rejection('saga-chapters');
            return { reminder, chapters: lines, post };
        }
        if (lines.length < 2 || lines.length > ROMAN_NUMERALS.length)
            throw new Rejection('saga-chapters');
        if (sacrificeAfter && sacrificeAfter.toUpperCase() !== ROMAN_NUMERALS[lines.length - 1])
            throw new Rejection('saga-chapters');
        return { reminder, chapters: lines.map((line, index) => `${ROMAN_NUMERALS[index]} — ${line}`), post };
    }

    // {preText} when a design's reminder differs from the template's own.
    preText(reminder, standard) {
        if (!reminder) return {};
        const text = this.rulesText(reminder);
        return sameText(text, standard) ? {} : { preText: text };
    }

    saga(face) {
        const { reminder, chapters, post } = this.sagaParts(face.specialText || face.rulesText);
        const isCreature = /\bcreature\b/i.test(face.type);
        if (post.length && !isCreature) throw new Rejection('saga-post-text');
        const plain = line => line.replace(BBCODE_TAG, '').trim();
        return {
            template: isCreature ? 'magic/M15/SagaCreature' : 'magic/M15/Saga',
            ...this.coloredFields(face, chapters.join('\n')),
            ...this.preText(reminder, SAGA_PRE_TEXT(lastChapter(chapters.map(plain)))),
            ...(post.length ? { postText: this.rulesText(post.join('\n')) } : {}),
            ...(isCreature ? powerToughness(face.pt) : {})
        };
    }

    classLevels(text) {
        const lines = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);
        const plain = line => line.replace(BBCODE_TAG, '').trim();
        const reminder = lines[0] && REMINDER_LINE.test(plain(lines[0])) ? lines.shift() : null;
        let levels = 0;
        const converted = lines.map(line => {
            const match = plain(line).match(CLASS_LEVEL);
            if (!match) return line;
            levels++;
            return `${match[1]}: ${match[2]}`;
        });
        if (!levels) throw new Rejection('class-levels');
        return { reminder, rulesText: converted.join('\n') };
    }

    class(face) {
        const { reminder, rulesText } = this.classLevels(face.specialText || face.rulesText);
        return {
            template: 'magic/M15/Class',
            ...this.coloredFields(face, rulesText),
            ...this.preText(reminder, CLASS_PRE_TEXT)
        };
    }

    // Returns the rules text in Card Magician's leveler syntax, and the base P/T.
    levelerText(text, cardPT) {
        // Card Magician only reads ranges ("1-3", "4+").
        if (SINGLE_LEVEL_MARKER.test(text)) throw new Rejection('leveler-single-level');
        const markers = [...text.matchAll(LEVEL_MARKER)];
        if (!markers.length) throw new Rejection('leveler-no-levels');
        const base = text.slice(0, markers[0].index);
        const basePT = base.match(TRAILING_PT)?.[1].trim() || cardPT;
        if (!basePT) throw new Rejection('leveler-base-pt');
        const parts = [base.replace(TRAILING_PT, '').trim()];
        markers.forEach((marker, index) => {
            const end = markers[index + 1]?.index ?? text.length;
            const content = text.slice(marker.index + marker[0].length, end);
            const pt = content.match(TRAILING_PT);
            if (!pt) throw new Rejection('leveler-level-pt');
            const abilities = content.replace(TRAILING_PT, '').trim();
            parts.push(`LEVEL ${marker[1].replace(/\s+/g, '')}`, pt[1].trim(), ...(abilities ? [abilities] : []));
        });
        return { rulesText: parts.join('\n'), pt: basePT };
    }

    leveler(face) {
        const { rulesText, pt } = this.levelerText(face.specialText || face.rulesText, face.pt);
        return {
            template: 'magic/M15/Main',
            ...this.coloredFields(face, rulesText),
            ...powerToughness(pt)
        };
    }

    // Battles print their defense (EggHub's loyalty) in a shield at the
    // bottom right; the M15 Battle template draws the card sideways.
    battle(face) {
        const defense = String(face.loyalty ?? '').trim();
        if (!defense) throw new Rejection('battle-without-defense');
        return {
            template: 'magic/M15/Battle',
            ...this.coloredFields(face),
            defense,
            ...powerToughness(face.pt)
        };
    }

    // The face template follows the face's type, as a Card Magician user
    // would choose it.
    byType(face) {
        if (/\bplaneswalker\b/i.test(face.type)) return this.walker(face);
        if (/\bsaga\b/i.test(face.type)) return this.saga(face);
        if (BATTLE_TYPE.test(face.type)) return this.battle(face);
        return this.main(face);
    }
}

class Strategy {
    static artSlots = ['front.artImage'];

    constructor(faces, context) {
        this.faces = faces;
        this.context = context;
    }

    printing(card) {
        return { rarity: rarityOf(card, this.context.seed), setCode: String(card.set ?? '') };
    }
}

const LAND_TYPE = /\bland\b/i;
const BATTLE_TYPE = /\bbattle\b/i;
const TOKEN_TYPE = /\btoken\b/i;
const EMBLEM_TYPE = /\bemblem\b/i;
// Words in the type line of a helper card: a reminder of a mechanic, a
// designation (the City's Blessing), and so on. Many have no type at all.
const HELPER_TYPE = /\b(?:reminder|designation|helper|keyword|mechanics?|archetypes?)\b/i;
const HELPER_LABEL = /\b(reminder|designation|keyword|mechanic)\b/i;
const CARD_TYPE = /\b(?:creature|artifact|enchantment|instant|sorcery|land|planeswalker|battle|emblem)\b/i;
// A draft archetype per color pair: "{W}{U} Fliers ...", "WU — Fliers".
const COLOR_PAIR_LINE = /^\s*(?:\[[ib]\]\s*)*(?:\{[WUBRG]\}\{[WUBRG]\}|[WUBRG]{2}\b)/;
const ARCHETYPES_NAME = /\barchetypes?\b/i;
const ARCHETYPE_LINES = 3;
// Longer helper texts are lore pages, which overflow the helper templates.
const HELPER_TEXT_LIMIT = 600;

function hasText(text) {
    return Boolean(text.replace(BBCODE_TAG, '').replace(/[\s\u200b]/g, ''));
}

// A design with no card type: helper cards, emblems and archetype cards.
function isHelperShaped(card, face) {
    if (!['token', 'normal'].includes(card.shape) || face.cost || face.pt) return false;
    if (!face.type) return card.shape === 'token';
    return HELPER_TYPE.test(face.type) && !CARD_TYPE.test(face.type);
}

// Emblems: "Emblem — Rheila". M20/Emblem prints the type line;
// M20/MechanicEmblem only the name.
class EmblemStrategy extends Strategy {
    static layout = 'emblem';

    static matches(card) {
        return ['token', 'normal'].includes(card.shape) && EMBLEM_TYPE.test(String(card.type ?? ''));
    }

    convert(card) {
        const face = readFace(card);
        if (!hasText(face.rulesText)) throw new Rejection('emblem-without-text');
        return {
            front: {
                template: 'magic/M20/Emblem',
                ...this.faces.textFields(face),
                rarity: 'emblem',
                setCode: String(card.set ?? '')
            }
        };
    }
}

// A set's draft archetypes on one card: a line per color pair.
class ArchetypesStrategy extends Strategy {
    static layout = 'archetypes';

    static artSlots = [];

    static matches(card) {
        const face = readFace(card);
        if (!isHelperShaped(card, face)) return false;
        const pairs = face.rulesText.split('\n').filter(line => COLOR_PAIR_LINE.test(line)).length;
        return ARCHETYPES_NAME.test(face.name) || pairs >= ARCHETYPE_LINES;
    }

    convert(card) {
        const face = readFace(card);
        if (!face.name) throw new Rejection('missing-name');
        if (!hasText(face.rulesText)) throw new Rejection('helper-without-text');
        return {
            front: {
                template: 'magic/M20/Archetypes',
                name: face.name,
                rulesText: this.faces.rulesText(face.rulesText, { bold: true }),
                rarity: 'ad',
                setCode: String(card.set ?? '')
            }
        };
    }
}

// Helper cards that explain a mechanic or track something: M20/Mechanic
// prints a name, an optional caption or lead paragraph (preText) and the text.
class ReminderStrategy extends Strategy {
    static layout = 'reminder';

    static artSlots = [];

    static matches(card) {
        return isHelperShaped(card, readFace(card));
    }

    // The caption is the helper's kind ("Reminder") when its type names one.
    // Otherwise, for every other design with more than one paragraph, the
    // first paragraph leads, as on Card Magician's own helper cards.
    parts(face) {
        const label = face.type.match(HELPER_LABEL)?.[1];
        const paragraphs = face.rulesText.replace(/\r\n?/g, '\n').split(/\n+/).filter(hasText);
        if (label && this.context.seed % 2) {
            return { preText: label[0].toUpperCase() + label.slice(1).toLowerCase(), rulesText: face.rulesText };
        }
        if (paragraphs.length > 1 && this.context.seed % 3 === 0)
            return { preText: paragraphs[0], rulesText: paragraphs.slice(1).join('\n') };
        return { preText: '', rulesText: face.rulesText };
    }

    convert(card) {
        const face = readFace(card);
        if (!face.name) throw new Rejection('missing-name');
        if (!hasText(face.rulesText)) throw new Rejection('helper-without-text');
        if (face.rulesText.length > HELPER_TEXT_LIMIT) throw new Rejection('helper-text-too-long');
        const { preText, rulesText } = this.parts(face);
        return {
            front: {
                template: 'magic/M20/Mechanic',
                name: face.name,
                preText: preText ? this.faces.rulesText(preText, { bold: true }) : '',
                rulesText: this.faces.rulesText(rulesText, { bold: true }),
                rarity: 'helper',
                setCode: String(card.set ?? '')
            }
        };
    }
}

// Lands without rules text, basic lands above all. They render as main
// cards, or in Card Magician's textless land template (templates.js).
class LandStrategy extends Strategy {
    static layout = 'land';

    static matches(card) {
        const face = readFace(card);
        return card.shape === 'normal' && LAND_TYPE.test(face.type) && !TOKEN_TYPE.test(face.type)
            && !face.cost && !face.pt && !hasText(face.rulesText);
    }

    convert(card) {
        return { front: { ...this.faces.main(readFace(card)), ...this.printing(card) } };
    }
}

// Battles: EggHub's battle shape, and normal designs typed Battle. (A few
// designs use the battle shape for other card types; those are skipped.)
class BattleStrategy extends Strategy {
    static layout = 'battle';

    static matches(card) {
        return ['normal', 'battle'].includes(card.shape) && BATTLE_TYPE.test(String(card.type ?? ''));
    }

    convert(card) {
        return { front: { ...this.faces.battle(readFace(card)), ...this.printing(card) } };
    }
}

class MainStrategy extends Strategy {
    static layout = 'main';

    static matches(card) {
        return card.shape === 'normal';
    }

    convert(card) {
        return { front: { ...this.faces.main(readFace(card)), ...this.printing(card) } };
    }
}

class WalkerStrategy extends Strategy {
    static layout = 'walker';

    static matches(card) {
        return card.shape === 'planeswalker';
    }

    convert(card) {
        return { front: { ...this.faces.walker(readFace(card)), ...this.printing(card) } };
    }
}

class SagaStrategy extends Strategy {
    static layout = 'saga';

    static matches(card) {
        return card.shape === 'saga';
    }

    convert(card) {
        return { front: { ...this.faces.saga(readFace(card)), ...this.printing(card) } };
    }
}

class ClassStrategy extends Strategy {
    static layout = 'class';

    // EggHub's class shape is also used for other leveled designs; only cards
    // typed as Classes are Classes.
    static matches(card) {
        return card.shape === 'class';
    }

    convert(card) {
        const face = readFace(card);
        if (!/\bclass\b/i.test(face.type)) throw new Rejection('class-type');
        return { front: { ...this.faces.class(face), ...this.printing(card) } };
    }
}

class LevelerStrategy extends Strategy {
    static layout = 'leveler';

    static matches(card) {
        return card.shape === 'leveler';
    }

    convert(card) {
        return { front: { ...this.faces.leveler(readFace(card)), ...this.printing(card) } };
    }
}

// Tokens have no mana cost or rarity; the Token template prints "Token" only
// when it is part of the type line.
class TokenStrategy extends Strategy {
    static layout = 'token';

    static matches(card) {
        return card.shape === 'token';
    }

    convert(card) {
        const face = readFace(card);
        const fields = this.faces.textFields(face);
        const superType = /\btoken\b/i.test(fields.superType)
            ? fields.superType
            : `Token ${fields.superType}`.trim();
        const colors = colorOverride(face.color);
        return {
            front: {
                template: 'magic/M15/Token',
                ...fields,
                superType,
                ...(colors.length ? { colorOverride: colors } : {}),
                ...powerToughness(face.pt),
                setCode: String(card.set ?? '')
            }
        };
    }
}

class AdventureStrategy extends Strategy {
    static layout = 'adventure';

    static matches(card) {
        return card.shape === 'adventure';
    }

    convert(card) {
        const main = this.faces.main(readFace(card));
        const adventure = this.faces.coloredFields(readFace(card, '2'));
        return {
            front: {
                ...main,
                template: 'magic/M15/Adventure',
                ...this.printing(card),
                adventure
            }
        };
    }
}

// A split card's first (left) half is the bottom of the upright card.
class SplitStrategy extends Strategy {
    static layout = 'split';

    static matches(card) {
        return card.shape === 'fuse split' || card.shape === 'spli';
    }

    half(face) {
        return { ...this.faces.coloredFields(face), ...powerToughness(face.pt) };
    }

    // Rooms use EggHub's split shape. Card Magician's Room template prints one
    // type line (the bottom door's) and an optional shared text.
    room(card, first, second, sharedText) {
        const top = this.faces.coloredFields(second);
        delete top.superType;
        delete top.subType;
        return {
            front: {
                template: 'magic/M15/Room',
                ...this.printing(card),
                illustrator: first.artist,
                top,
                bottom: this.faces.coloredFields(first),
                ...(sharedText ? { roomText: this.faces.rulesText(sharedText) } : {})
            }
        };
    }

    convert(card) {
        const first = readFace(card);
        const second = readFace(card, '2');
        const fuseText = String(card.rules_text3 ?? '').trim();
        if (/\broom\b/i.test(first.type) && /\broom\b/i.test(second.type || first.type))
            return this.room(card, first, second, fuseText);
        return {
            front: {
                template: 'magic/M15/Split',
                ...this.printing(card),
                illustrator: first.artist,
                top: this.half(second),
                bottom: this.half(first),
                ...(fuseText ? { fuseText: this.faces.rulesText(fuseText) } : {})
            }
        };
    }
}

class AftermathStrategy extends Strategy {
    static layout = 'aftermath';

    static artSlots = ['front.top.artImage', 'front.bottom.artImage'];

    static matches(card) {
        return card.shape === 'aftermath';
    }

    half(face) {
        return { ...this.faces.coloredFields(face), ...powerToughness(face.pt) };
    }

    convert(card) {
        const top = readFace(card);
        return {
            front: {
                template: 'magic/M15/Aftermath',
                ...this.printing(card),
                illustrator: top.artist,
                top: this.half(top),
                bottom: this.half(readFace(card, '2'))
            }
        };
    }
}

const DOUBLE_FACED = {
    'transform double faced': 'transform',
    'transforming double faced': 'transform',
    'double faced': 'transform',
    'modal double faced': 'modal'
};

const FACE_SYMBOLS = {
    transform: { front: 'day', back: 'night' },
    // A battle that transforms: Card Magician's battle and back-face symbols.
    battle: { front: 'battle', back: 'back_triangle' },
    modal: { front: 'modal_front/autodetect', back: 'modal_back/autodetect' }
};

// About a fifth of EggHub's double-faced designs name both faces
// "Front // Back"; each printed face shows only its own name.
function faceName(name, index) {
    const names = name.split(' // ');
    return names.length === 2 ? names[index].trim() : name;
}

class DoubleFacedStrategy extends Strategy {
    static layout = 'double-faced';

    static artSlots = ['front.artImage', 'back.artImage'];

    static matches(card) {
        return Object.hasOwn(DOUBLE_FACED, card.shape);
    }

    convert(card) {
        const kind = DOUBLE_FACED[card.shape];
        const battle = kind === 'transform' && BATTLE_TYPE.test(readFace(card).type);
        const symbols = FACE_SYMBOLS[battle ? 'battle' : kind];
        const printing = this.printing(card);
        const face = (suffix, index, faceSymbol) => {
            const data = readFace(card, suffix);
            const fields = this.faces.byType({ ...data, name: faceName(data.name, index) });
            return { ...fields, ...printing, faceSymbol };
        };
        return { front: face('', 0, symbols.front), back: face('2', 1, symbols.back) };
    }
}

const STRATEGIES = [
    EmblemStrategy, ArchetypesStrategy, ReminderStrategy, LandStrategy, BattleStrategy, MainStrategy, WalkerStrategy, SagaStrategy, ClassStrategy, LevelerStrategy, TokenStrategy,
    AdventureStrategy, SplitStrategy, AftermathStrategy, DoubleFacedStrategy
];

export default class M15Converter {
    constructor(symbols) {
        this.faces = new FaceConverter(symbols);
    }

    /**
     * @returns {{card: object, layout: string, artSlots: string[]} | {rejected: string}}
     */
    convert(card, context) {
        const Strategy = STRATEGIES.find(candidate => candidate.matches(card));
        if (!Strategy) return { rejected: `unsupported-shape:${card.shape}` };
        try {
            const converted = new Strategy(this.faces, context).convert(card);
            if (anyNonLatin(converted)) return { rejected: 'non-latin-script' };
            return { card: converted, layout: Strategy.layout, artSlots: Strategy.artSlots };
        } catch (error) {
            if (error instanceof Rejection) return { rejected: error.reason };
            throw error;
        }
    }
}
