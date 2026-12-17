// Canvas provenance tracker, injected into Card Conjurer before its scripts
// run. Card Conjurer draws each word with fillText onto a line canvas, then
// draws that onto a paragraph canvas, the text canvas and finally the card
// canvas. Every canvas here keeps the marks drawn on it: text runs from
// fillText and mana symbols from drawImage, each with the matrix from its own
// space to the canvas's pixels. Drawing one canvas onto another carries the
// source's marks over, transformed; resizing a canvas or clearing part of it
// drops the marks there. Rendering is unchanged.
(() => {
    const marks = new WeakMap();
    const list = canvas => {
        let found = marks.get(canvas);
        if (!found) marks.set(canvas, found = []);
        return found;
    };
    const multiply = (m, n) => [
        m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
    const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const transform = context => {
        const t = context.getTransform();
        return [t.a, t.b, t.c, t.d, t.e, t.f];
    };
    // A text mark's anchor is the middle of its baseline; an image's, its center.
    const anchor = mark => mark.kind === 'text' ? apply(mark.matrix, mark.width / 2, 0) : apply(mark.matrix, 0.5, 0.5);
    // Images worth following: mana and other inline symbols, and the flavor bar.
    const TRACKED_IMAGE = /\/img\/manaSymbols\//;
    let source = null;
    window.__mtgrrSource = value => { source = value; };

    const P = CanvasRenderingContext2D.prototype;
    const fillText = P.fillText;
    P.fillText = function (text, x, y, maxWidth) {
        text = String(text);
        if (text.trim()) {
            const metrics = this.measureText(text);
            let width = metrics.width;
            let scale = 1;
            if (maxWidth !== undefined && width > maxWidth) { scale = maxWidth / width; width = maxWidth; }
            let left = x;
            if (this.textAlign === 'center') left -= width / 2;
            else if (this.textAlign === 'right' || this.textAlign === 'end') left -= width;
            // Text space: x along the run from its left end, y = 0 on its baseline.
            list(this.canvas).push({
                kind: 'text', text, source, font: this.font, width, baseline: this.textBaseline,
                matrix: multiply(transform(this), [scale, 0, 0, 1, left, y])
            });
        }
        return fillText.apply(this, arguments);
    };

    const drawImage = P.drawImage;
    P.drawImage = function (image, ...args) {
        const width = image.width, height = image.height;
        let sx = 0, sy = 0, sw = width, sh = height, dx, dy, dw = width, dh = height;
        if (args.length === 2) [dx, dy] = args;
        else if (args.length === 4) [dx, dy, dw, dh] = args;
        else [sx, sy, sw, sh, dx, dy, dw, dh] = args;
        const isCanvas = image instanceof HTMLCanvasElement || image instanceof OffscreenCanvas;
        const tracked = isCanvas ? marks.get(image)?.length : image instanceof HTMLImageElement && TRACKED_IMAGE.test(image.src);
        if (tracked && sw && sh && this.globalCompositeOperation === 'source-over') {
            const map = multiply(transform(this), [dw / sw, 0, 0, dh / sh, dx - sx * dw / sw, dy - sy * dh / sh]);
            const target = list(this.canvas);
            if (isCanvas) {
                for (const mark of marks.get(image)) {
                    const [ax, ay] = anchor(mark);
                    if (ax >= sx && ax <= sx + sw && ay >= sy && ay <= sy + sh)
                        target.push({ ...mark, matrix: multiply(map, mark.matrix) });
                }
            } else {
                // Image space: the unit square.
                target.push({ kind: 'image', src: image.src, source, matrix: multiply(map, [sw, 0, 0, sh, sx, sy]) });
            }
        }
        return drawImage.call(this, image, ...args);
    };

    const clearRect = P.clearRect;
    P.clearRect = function (x, y, w, h) {
        const all = marks.get(this.canvas);
        if (all?.length) {
            const inverse = this.getTransform().inverse();
            marks.set(this.canvas, all.filter(mark => {
                const [ax, ay] = anchor(mark);
                const point = inverse.transformPoint({ x: ax, y: ay });
                return point.x < x || point.x > x + w || point.y < y || point.y > y + h;
            }));
        }
        return clearRect.apply(this, arguments);
    };

    for (const property of ['width', 'height']) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, property);
        Object.defineProperty(HTMLCanvasElement.prototype, property, {
            ...descriptor,
            set(value) { marks.delete(this); descriptor.set.call(this, value); }
        });
    }

    /** The marks on a canvas that lie on it. */
    window.__mtgrrMarks = canvas => (marks.get(canvas) ?? []).filter(mark => {
        const [ax, ay] = anchor(mark);
        return ax >= 0 && ay >= 0 && ax <= canvas.width && ay <= canvas.height;
    }).map(mark => ({ ...mark }));
})();
