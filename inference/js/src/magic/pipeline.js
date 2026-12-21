import { keepByMask, rescaleLine, scaledCard } from '../engine/detector.js';
import { cropImage, pyRound, resize } from '../engine/pillow.js';
import { turned } from '../engine/transpose.js';
import { windowInputs } from '../engine/visual.js';
import { artBoxes, visibilityFor } from './art.js';
import { cutArt } from './cutArt.js';
import { halfLine } from './assemble.js';
import { assembleRecord } from './record.js';
import { battleFace, cardFacts, facts, framedTemplate } from './rules.js';
import {
    HALVES, SIDEWAYS, WINDOW_FACTS, cardText, footerLines, hasNameOrType, hasTextTurns,
    textViews
} from './views.js';

const NOT_A_CARD = 'not a card: no name or type line found';

function thumbFacts(seen) {
    const kept = Object.entries(seen).filter(([fact]) => !WINDOW_FACTS.has(fact));
    return Object.fromEntries(kept);
}

class MagicCardRead {
    constructor(engine, image, { art = false } = {}) {
        this.engine = engine;
        this.image = image;
        this.wantsArt = art;
        const { image: scaled, scale } = scaledCard(image, this.width);
        this.scaled = scaled;
        this.scale = scale;
        this.found = {};
        this.lines = {};
    }

    get width() {
        return this.engine.config.detector.width;
    }

    get visualConfig() {
        return this.engine.config.visual;
    }

    async look() {
        const found = await this.engine.detect(this.scaled);
        this.seen = await this.engine.see(this.scaled, found);
        const upright = cardFacts(facts(found), this.seen);
        const side = await this.sideways(upright, found);
        this.turn = side?.turn ?? 0;
        this.found[0] = side?.found ?? found;
        this.card = this.turn ? cardFacts(facts(this.found[0]), this.seen) : upright;
        const views = textViews(this.card, this.image, this.turn);
        Object.assign(this.card, { turn: this.turn }, views);
        this.mark();
    }

    async sideways(upright, found) {
        if (hasTextTurns(upright.layout) || hasNameOrType(found)) return null;
        let best = null;
        for (const turn of SIDEWAYS) {
            const lines = await this.engine.detect(turned(this.scaled, turn));
            if (cardText(lines) > cardText(best?.found ?? []))
                best = { turn, found: lines };
        }
        if (best) await this.seeSideways(best);
        return best;
    }

    async seeSideways({ turn, found }) {
        const view = turned(this.scaled, turn);
        const scale = this.width / view.width;
        const upright = resize(view, this.width, pyRound(view.height * scale), 'bicubic');
        const inputs = windowInputs(upright, found, this.visualConfig, { scale });
        this.seen = { ...thumbFacts(this.seen), ...await this.engine.seeInputs(inputs) };
    }

    mark() {
        if (this.turn) {
            const named = this.found[0].some(line => line.region === 'name');
            this.card.meldStyle = named ? 'top' : 'bottom';
            return;
        }
        const upright = this.card.textTurns.length === 1 && this.card.textTurns[0] === 0;
        if (upright && !hasNameOrType(this.found[0])) this.card.error = NOT_A_CARD;
    }

    async detectViews() {
        this.uprightImage = turned(this.image, this.turn);
        this.uprightScaled = turned(this.scaled, this.turn);
        for (const turn of this.card.views.slice(1)) {
            const found = await this.engine.detect(turned(this.uprightScaled, turn));
            this.found[turn] = found;
            if (this.isTransformingBattle(turn, found)) this.card.faceSymbol = 'battle';
        }
    }

    isTransformingBattle(turn, found) {
        const { layout, textTurns } = this.card;
        return layout === 'battle' && textTurns.includes(turn) && battleFace(found);
    }

    halfInputs() {
        const turn = this.card.textTurns.at(-1);
        if (!turn) return null;
        const found = this.found[turn];
        const middle = halfLine(found);
        const top = middle === null ? [] : found.filter(line => line.left >= middle);
        if (!top.some(line => line.region === 'type')) return null;
        const view = turned(this.uprightScaled, turn);
        const left = pyRound(middle);
        const half = cropImage(view, left, 0, view.width, view.height);
        const scale = this.width / half.width;
        const scaled = resize(half, this.width, pyRound(half.height * scale), 'bicubic');
        const shifted = top.map(line => ({
            ...line, left: line.left - left, right: line.right - left
        }));
        const settings = { scale, kinds: ['rarity'] };
        return windowInputs(scaled, shifted, this.visualConfig, settings);
    }

    async halfRarity() {
        if (!HALVES.has(this.card.layout)) return;
        const inputs = this.halfInputs();
        if (!inputs?.rarity) return;
        const { rarity, rarityConfidence } = await this.engine.seeInputs(inputs);
        Object.assign(this.card, { rarity, rarityConfidence });
    }

    maskRows() {
        const { sourceTemplate, frame } = this.card;
        const framed = this.engine.maskRows(framedTemplate(sourceTemplate, frame));
        return framed ?? this.engine.maskRows(sourceTemplate);
    }

    keptLines() {
        const first = this.turn
            ? this.found[0]
            : keepByMask(this.found[0], this.maskRows());
        const kept = [[0, first]];
        for (const turn of this.card.views.slice(1)) {
            const found = this.found[turn];
            const text = this.card.textTurns.includes(turn);
            kept.push([turn, text ? found : footerLines(found)]);
        }
        return kept;
    }

    async readViews() {
        const items = [];
        const owners = [];
        for (const [turn, lines] of this.keptLines()) {
            const image = turned(this.uprightImage, turn);
            for (const line of lines) {
                items.push({ image, line: rescaleLine(line, 1 / this.scale) });
                owners.push([turn, line]);
            }
        }
        const texts = await this.engine.read(items);
        for (const turn of this.card.views) this.lines[turn] = [];
        owners.forEach(([turn, line], index) => {
            this.lines[turn].push({ ...line, text: texts[index] });
        });
    }

    finish() {
        let card = this.card;
        if (!hasTextTurns(card.layout) && this.lines[0].length)
            card = { ...card, ...cardFacts(facts(this.lines[0]), this.seen) };
        const clear = Boolean(this.seen.clear);
        const boxes = this.turn ? [] : artBoxes(card, this.found[0], clear);
        const entry = ([slot, box], index) => this.artEntry(card, slot, box, index);
        card.art = boxes.map(entry);
        const views = {};
        for (const turn of card.views)
            views[turn] = this.lines[turn].map(line => rescaleLine(line, 1 / this.scale));
        return assembleRecord(card, views);
    }

    artEntry(card, slot, box, index) {
        const entry = { slot, box: box.map(value => pyRound(value / this.scale)) };
        if (!this.artMaps) return entry;
        const { shown, templates } = this.artMaps;
        const visibility = visibilityFor(templates, card.sourceTemplate, index, box);
        entry.cut = cutArt(this.image, entry.box, visibility, shown);
        return entry;
    }

    async run() {
        await this.look();
        if (this.card.error) return { error: this.card.error };
        await this.detectViews();
        await this.halfRarity();
        await this.readViews();
        if (this.wantsArt) this.artMaps = await this.engine.artMaps();
        return this.finish();
    }
}

export async function readMagicCard(engine, source, options = {}) {
    let image;
    try {
        image = await engine.decode(source);
    } catch (error) {
        return { error: `unreadable image: ${error.message}` };
    }
    return new MagicCardRead(engine, image, options).run();
}
