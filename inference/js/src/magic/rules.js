import { frameColor } from './frameColor.js';

const WIDTH = 750;

const TEMPLATES = {
    main: 'magic/M15/Main',
    leveler: 'magic/M15/Main',
    token: 'magic/M15/Token',
    walker: 'magic/M15/Walker',
    saga: 'magic/M15/Saga',
    sagaCreature: 'magic/M15/SagaCreature',
    class: 'magic/M15/Class',
    adventure: 'magic/M15/Adventure',
    land: 'magic/M15/Main',
    emblem: 'magic/M20/Emblem',
    archetypes: 'magic/M20/Archetypes',
    mechanic: 'magic/M20/Mechanic',
    mechanicEmblem: 'magic/M20/MechanicEmblem',
    map: 'magic/Spotlight/Map'
};
const TEXTLESS_LAND_TEMPLATE = 'magic/M15/Land';
const LAND_TYPE = /(?<![\p{L}\p{N}_])land(?![\p{L}\p{N}_])/iu;
const TOKEN_TYPE = /(?<![\p{L}\p{N}_])token(?![\p{L}\p{N}_])/iu;
const EMBLEM_TYPE = /^\s*emblem(?![\p{L}\p{N}_])/iu;
const LEVEL_UP = /(?<![\p{L}\p{N}_])level up(?![\p{L}\p{N}_])/iu;
const LEVEL_RANGE = /^\p{Nd}+\s*(?:-\s*\p{Nd}+|\+)$/u;

const FACE_SYMBOL_NAME_LEFT = [100, 140];
const INDICATOR_TYPE_LEFT = 83;
const CENTERED = 12;
const WALKER_NAME_BASELINE = 80;
const TOKEN_TYPE_BASELINE = 680;
const TOKEN_NAME_LEFT = 90;
const LOW_TYPE_BASELINE = 880;
const TALL_WALKER_TYPE_BASELINE = 590;
const LEVEL_LABEL_RIGHT = 225;
const ARCHETYPES_NAME_BASELINE = 70;
const MECHANIC_NAME_BASELINE = 300;
const MAP_NAME_BASELINE = 88;
const MAP_FAMILIES = new Set(['main', 'token']);

const FAMILY_LAYOUTS = {
    main: 'main',
    leveler: 'leveler',
    token: 'token',
    walker: 'walker',
    saga: 'saga',
    sagaCreature: 'saga',
    class: 'class',
    adventure: 'adventure',
    land: 'land',
    emblem: 'emblem',
    archetypes: 'archetypes',
    mechanic: 'reminder',
    mechanicEmblem: 'reminder',
    map: 'main'
};
const ROTATED_TEMPLATES = {
    split: 'magic/M15/Split',
    aftermath: 'magic/M15/Aftermath',
    room: 'magic/M15/Room'
};
const BATTLE_TEMPLATE = 'magic/M15/Battle';
const SOURCE_TEMPLATES = {
    mse: {
        walker: 'mse/m15-mainframe-planeswalker',
        saga: 'mse/m15-saga',
        sagaCreature: 'mse/m15-saga',
        adventure: 'mse/m15-adventure',
        token: 'mse/m15-mainframe-tokens',
        battle: 'mse/m15-mainframe-battles',
        split: 'mse/m15-split-fusable',
        aftermath: 'mse/m15-aftermath',
        default: 'mse/m15-altered'
    },
    'card-conjurer': { default: 'cc/m15Regular' }
};
const FACE_LAYOUTS = {
    day: 'transform',
    night: 'transform',
    modal_front: 'modal',
    modal_back: 'modal',
    back_triangle: 'transform',
    battle: 'transform'
};
const BATTLE_FACE_NAME_LEFT = 172;
const FRAME_TEMPLATES = {
    Classic: new Set(['Main', 'Saga', 'Split', 'Token', 'Walker']),
    M20: new Set(['Token'])
};
const WATERMARK_TEMPLATES = new Set(['magic/M15/Main']);
const COLORS = ['W', 'U', 'B', 'R', 'G'];

function first(lines) {
    if (!lines?.length) return null;
    let best = lines[0];
    for (const line of lines)
        if (line.baseline < best.baseline) best = line;
    return best;
}

function has(regions, region) {
    return Boolean(regions[region]?.length);
}

function textOf(line) {
    return line.text ?? '';
}

function isWalker(regions, name) {
    return has(regions, 'loyalty') || has(regions, 'loyaltyCost')
        || Boolean(name && name.baseline < WALKER_NAME_BASELINE);
}

function isAdventure(regions, kind) {
    const names = regions.name ?? [];
    return Boolean(kind) && names.length > 1
        && names.some(line => line.baseline > kind.baseline);
}

function isToken(name, kind) {
    if (!name || !kind) return false;
    const placed = kind.baseline > TOKEN_TYPE_BASELINE || name.left > TOKEN_NAME_LEFT;
    return placed && Math.abs((name.left + name.right) / 2 - WIDTH / 2) < CENTERED;
}

function isLevelLabel(line) {
    return line.right < LEVEL_LABEL_RIGHT
        && textOf(line).trim().toUpperCase() === 'LEVEL';
}

function isLevelRange(line) {
    return line.right < LEVEL_LABEL_RIGHT && LEVEL_RANGE.test(textOf(line).trim());
}

function isLeveler(rules) {
    if (rules.some(isLevelLabel)) return true;
    return rules.some(line => LEVEL_UP.test(textOf(line))) && rules.some(isLevelRange);
}

function family(regions, name, kind) {
    if (isWalker(regions, name)) return 'walker';
    if (has(regions, 'chapter')) return has(regions, 'pt') ? 'sagaCreature' : 'saga';
    if (isAdventure(regions, kind)) return 'adventure';
    return plainFamily(regions, name, kind);
}

function plainFamily(regions, name, kind) {
    if (isToken(name, kind)) return 'token';
    if (kind && kind.baseline > LOW_TYPE_BASELINE)
        return has(regions, 'pre') ? 'class' : 'saga';
    if (isLeveler(regions.rules ?? [])) return 'leveler';
    return 'main';
}

function isLand(regions, kind) {
    if (!kind) return false;
    if (['cost', 'pt', 'pre', 'chapter', 'loyalty'].some(region => has(regions, region)))
        return false;
    const flavor = first(regions.flavor ?? []);
    if ((regions.rules ?? []).some(line => !flavor || line.baseline < flavor.baseline))
        return false;
    const text = regions.type.map(textOf).join(' ');
    return LAND_TYPE.test(text) && !TOKEN_TYPE.test(text);
}

function byRegion(lines) {
    const regions = {};
    for (const line of lines) {
        regions[line.region] ??= [];
        regions[line.region].push(line);
    }
    return regions;
}

function familyOf(regions, name, kind) {
    const found = family(regions, name, kind);
    if ((found === 'main' || found === 'saga') && isLand(regions, kind)) return 'land';
    return found;
}

function templateFacts(found, kind) {
    return {
        family: found,
        template: found === 'land' && kind.baseline > LOW_TYPE_BASELINE
            ? TEXTLESS_LAND_TEMPLATE : TEMPLATES[found],
        tallToken: found === 'token' && kind.baseline <= TOKEN_TYPE_BASELINE
    };
}

function hasFaceSymbol(name, found) {
    const [low, high] = FACE_SYMBOL_NAME_LEFT;
    return Boolean(name) && found !== 'token' && low < name.left && name.left < high;
}

export function battleFace(lines) {
    const name = first(lines.filter(line => line.region === 'name'));
    return Boolean(name && name.left > BATTLE_FACE_NAME_LEFT);
}

export function shownLayout(card) {
    if (card.layout !== 'battle') return card.layout;
    return FACE_LAYOUTS[card.faceSymbol] ?? card.layout;
}

export function facts(lines) {
    const regions = byRegion(lines);
    const name = first(regions.name ?? []);
    const kind = first(regions.type ?? []);
    const result = templateFacts(familyOf(regions, name, kind), kind);
    result.faceSymbol = hasFaceSymbol(name, result.family);
    result.colorIndicator = Boolean(kind && kind.left > INDICATOR_TYPE_LEFT);
    if (result.family === 'walker')
        result.tall = Boolean(kind && kind.baseline < TALL_WALKER_TYPE_BASELINE);
    return { ...result, ...nameFacts(name, kind, regions) };
}

function nameFacts(name, kind, regions) {
    const typeText = (regions.type ?? []).map(textOf).join(' ');
    const centre = name ? (name.left + name.right) / 2 : null;
    return {
        nameBaseline: name ? name.baseline : null,
        nameCentred: Boolean(name && Math.abs(centre - WIDTH / 2) < CENTERED),
        typed: Boolean(kind),
        emblemType: Boolean(kind && EMBLEM_TYPE.test(typeText))
    };
}

function isMap(lineFacts, visual) {
    const { family, nameBaseline, nameCentred } = lineFacts;
    return MAP_FAMILIES.has(family) && seenFace(visual) && nameCentred
        && nameBaseline < MAP_NAME_BASELINE;
}

function helperFamily(lineFacts) {
    if (lineFacts.typed) return lineFacts.emblemType ? 'emblem' : null;
    if (lineFacts.nameBaseline < ARCHETYPES_NAME_BASELINE) return 'archetypes';
    if (lineFacts.nameBaseline < MECHANIC_NAME_BASELINE) return 'mechanic';
    return 'mechanicEmblem';
}

function cardMagicianFamily(lineFacts, visual) {
    const baseline = lineFacts.nameBaseline ?? null;
    if (visual.renderer !== 'card-magician' || baseline === null) return null;
    if (isMap(lineFacts, visual)) return 'map';
    if (visual.frame !== 'M20') return null;
    return helperFamily(lineFacts);
}

export function framedTemplate(template, frame) {
    const name = template.split('/').pop();
    if (template.startsWith('magic/M15/') && FRAME_TEMPLATES[frame]?.has(name))
        return `magic/${frame}/${name}`;
    return template;
}

function seenFace(visual) {
    return visual.face !== undefined && visual.face !== null && visual.face !== 'none';
}

function settledFacts(lineFacts, visual) {
    const special = cardMagicianFamily(lineFacts, visual);
    if (special) {
        const template = TEMPLATES[special];
        return { ...lineFacts, family: special, template, tallToken: false };
    }
    if (lineFacts.tallToken && seenFace(visual))
        return { ...lineFacts, family: 'main', template: TEMPLATES.main };
    if (visual.frame === 'M20' && lineFacts.family === 'main')
        return { ...lineFacts, family: 'token', template: TEMPLATES.token };
    return lineFacts;
}

function layoutAndTemplate(lineFacts, visual) {
    if (Object.hasOwn(ROTATED_TEMPLATES, visual.layout))
        return [visual.layout, ROTATED_TEMPLATES[visual.layout], lineFacts];
    if (visual.layout === 'battle') return ['battle', BATTLE_TEMPLATE, lineFacts];
    const settled = settledFacts(lineFacts, visual);
    const layout = FACE_LAYOUTS[visual.face] ?? FAMILY_LAYOUTS[settled.family];
    return [layout, settled.template, settled];
}

function sourceTemplateOf(visual, family, template, layout) {
    const templates = SOURCE_TEMPLATES[visual.renderer] ?? {};
    if (Object.hasOwn(ROTATED_TEMPLATES, layout) || layout === 'battle')
        return templates[layout] ?? template;
    return templates[family] ?? templates.default ?? template;
}

function frameColorOf(visual, rotated) {
    if (visual.renderer !== 'card-magician' || rotated || visual.clear) return null;
    return frameColor(visual.frameColor ?? null);
}

function colorsOf(visual) {
    const indicator = visual.indicator ?? [];
    const colors = COLORS.filter((_, index) => Boolean(indicator[index]));
    return colors.length ? colors : null;
}

function watermarkOf(visual, template, rotated) {
    if (!WATERMARK_TEMPLATES.has(template) || rotated) return null;
    const watermark = visual.watermark ?? null;
    return watermark === 'none' ? null : watermark;
}

export function cardFacts(lineFacts, visual) {
    const rotated = Object.hasOwn(ROTATED_TEMPLATES, visual.layout);
    const [layout, template, settled] = layoutAndTemplate(lineFacts, visual);
    const source = sourceTemplateOf(visual, settled.family, template, layout);
    return {
        renderer: visual.renderer,
        layout,
        template,
        frame: visual.frame ?? null,
        sourceTemplate: source,
        faceSymbol: seenFace(visual) ? visual.face : null,
        rarity: visual.rarity ?? null,
        rarityConfidence: visual.rarityConfidence ?? null,
        colorIndicator: colorsOf(visual),
        watermark: watermarkOf(visual, template, rotated),
        frameColor: frameColorOf(visual, rotated)
    };
}
