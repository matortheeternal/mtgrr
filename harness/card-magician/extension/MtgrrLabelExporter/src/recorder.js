// Records what Card Magician paints while it renders a card face.
//
// cardToCanvas paints every grapheme with fillText, at a position it takes from
// DOM layout, and every image (frame pieces, symbols, art, SVG) with drawImage.
// Wrapping those two canvas methods captures the exact device-space geometry of
// everything on the card without changing Card Magician itself.
//
// The DOM source of each call is recovered from calls cardToCanvas makes just
// before painting: Range.setStart for the text node being drawn, and
// Element.getBoundingClientRect for the element whose background or SVG is drawn.
//
// Errors reported while a card renders are recorded too. Card Magician can
// still export a card when part of it fails (a missing frame asset leaves the
// frame out), so such images must be identifiable from their labels.

const INSTALLED = Symbol.for('mtgrr.recorder');
const PRECISION = 1000;
const MAX_PATH = 16;

const state = {
    recording: null,
    textNode: null,
    measured: null
};

function round(value) {
    return typeof value === 'number' ? Math.round(value * PRECISION) / PRECISION : value;
}

function matrixOf(ctx) {
    const { a, b, c, d, e, f } = ctx.getTransform();
    return [a, b, c, d, e, f].map(round);
}

function parentOf(node) {
    return node.parentElement ?? node.getRootNode()?.host ?? null;
}

function isCardBoundary(element) {
    return element.tagName === 'MODULE-CONTAINER' || element.tagName === 'CM-CARD-FACE';
}

function labelOf(element) {
    const tag = element.tagName.toLowerCase();
    const classes = [...element.classList];
    return classes.length ? `${tag}.${classes.join('.')}` : tag;
}

function isInsideCardFace(node) {
    let root = node.getRootNode();
    while (root instanceof ShadowRoot) {
        if (root.host.tagName === 'CM-CARD-FACE') return true;
        root = root.host.getRootNode();
    }
    return false;
}

// Child indexes from the card face down to the node, crossing shadow roots.
// cardToCanvas paints in stacking order, which is not reading order; sorting
// sources by this path restores document order.
function domOrder(node) {
    const order = [];
    let current = node;
    while (current.parentNode && current.tagName !== 'CM-CARD-FACE') {
        const parent = current.parentNode;
        order.push(Array.prototype.indexOf.call(parent.childNodes, current));
        current = parent instanceof ShadowRoot ? parent.host : parent;
    }
    return order.reverse();
}

export function describe(node) {
    const isText = node.nodeType === Node.TEXT_NODE;
    const path = [];
    let element = isText ? parentOf(node) : node;
    while (element && !isCardBoundary(element) && path.length < MAX_PATH) {
        path.push(labelOf(element));
        element = parentOf(element);
    }
    const container = element?.tagName === 'MODULE-CONTAINER' ? element : null;
    return {
        kind: isText ? 'text' : 'element',
        module: container?.getAttribute('module') ?? null,
        render: container?.getAttribute('render') ?? null,
        subcard: container?.getAttribute('subcard') ?? null,
        path: path.reverse(),
        order: domOrder(node),
        text: isText ? node.data : undefined
    };
}

function sourceUrl(image) {
    const url = image.currentSrc || image.src;
    if (!url) return image.constructor.name;
    if (url.startsWith('data:')) return url.slice(0, url.indexOf(','));
    if (url.startsWith('blob:')) return 'blob';
    return url.replace(/^cm-app:\/\/app\//, '');
}

function shadowOf(ctx) {
    if (!ctx.shadowBlur && !ctx.shadowOffsetX && !ctx.shadowOffsetY) return undefined;
    return {
        color: ctx.shadowColor,
        blur: round(ctx.shadowBlur),
        offset: [round(ctx.shadowOffsetX), round(ctx.shadowOffsetY)]
    };
}

function withoutCanvas({ canvas, ...entry }) {
    return entry;
}

function describeError(value) {
    if (value instanceof Error) return value.message;
    if (value instanceof ErrorEvent) return value.message;
    return String(value);
}

class Recording {
    glyphs = [];
    images = [];
    sources = [];
    errors = [];
    paintCount = 0;
    sourceIndexes = new Map();
    graphemeCounts = new Map();

    sourceIndex(node) {
        if (!node) return null;
        if (!this.sourceIndexes.has(node)) {
            this.sourceIndexes.set(node, this.sources.length);
            this.sources.push(describe(node));
        }
        return this.sourceIndexes.get(node);
    }

    nextGrapheme(node) {
        const index = this.graphemeCounts.get(node) ?? 0;
        this.graphemeCounts.set(node, index + 1);
        return index;
    }

    text(ctx, [text, x, y]) {
        const metrics = ctx.measureText(text);
        const node = state.textNode;
        this.glyphs.push({
            canvas: ctx.canvas,
            paint: this.paintCount++,
            text,
            x: round(x),
            y: round(y),
            matrix: matrixOf(ctx),
            font: ctx.font,
            fill: ctx.fillStyle,
            kerning: ctx.fontKerning,
            advance: round(metrics.width),
            ink: [
                metrics.actualBoundingBoxLeft,
                metrics.actualBoundingBoxRight,
                metrics.actualBoundingBoxAscent,
                metrics.actualBoundingBoxDescent
            ].map(round),
            shadow: shadowOf(ctx),
            source: this.sourceIndex(node),
            grapheme: node ? this.nextGrapheme(node) : null
        });
    }

    image(ctx, [image, ...args]) {
        const element = image instanceof Element && image.isConnected
            ? image : state.measured;
        this.images.push({
            canvas: ctx.canvas,
            paint: this.paintCount++,
            src: sourceUrl(image),
            args: args.map(round),
            matrix: matrixOf(ctx),
            alpha: round(ctx.globalAlpha),
            composite: ctx.globalCompositeOperation,
            filter: ctx.filter === 'none' ? undefined : ctx.filter,
            source: this.sourceIndex(element)
        });
    }

    error(kind, values) {
        this.errors.push({ kind, message: values.map(describeError).join(' ') });
    }

    result(canvas) {
        return {
            glyphs: this.glyphs.filter(glyph => glyph.canvas === canvas).map(withoutCanvas),
            images: this.images.filter(image => image.canvas === canvas).map(withoutCanvas),
            sources: this.sources,
            errors: this.errors
        };
    }
}

function wrap(prototype, name, observe) {
    const original = prototype[name];
    prototype[name] = function (...args) {
        if (state.recording) observe(this, args);
        return original.apply(this, args);
    };
}

function observeRangeStart(range, [node]) {
    if (node.nodeType === Node.TEXT_NODE) state.textNode = node;
}

function observeMeasurement(element) {
    if (isInsideCardFace(element)) state.measured = element;
}

export function installRecorder() {
    if (globalThis[INSTALLED]) return;
    globalThis[INSTALLED] = true;
    wrap(Range.prototype, 'setStart', observeRangeStart);
    wrap(Element.prototype, 'getBoundingClientRect', observeMeasurement);
    wrap(CanvasRenderingContext2D.prototype, 'fillText', (ctx, args) => {
        state.recording.text(ctx, args);
    });
    wrap(CanvasRenderingContext2D.prototype, 'drawImage', (ctx, args) => {
        state.recording.image(ctx, args);
    });
    wrap(console, 'error', (console, args) => state.recording.error('console', args));
    window.addEventListener('error', event => {
        state.recording?.error('error', [event.error ?? event]);
    });
    window.addEventListener('unhandledrejection', event => {
        state.recording?.error('unhandledrejection', [event.reason]);
    });
}

export function startRecording() {
    state.recording = new Recording();
    state.textNode = null;
    state.measured = null;
    return state.recording;
}

export function stopRecording() {
    state.recording = null;
}
