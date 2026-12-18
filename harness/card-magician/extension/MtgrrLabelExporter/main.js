import { installRecorder, startRecording, stopRecording } from './src/recorder.js';
import { measureModules } from './src/modules.js';
import { visibleWhitespace } from './src/whitespace.js';
import BufferArtifact from './src/BufferArtifact.js';

const SCHEMA = 'mtgrr/card-magician-render@1';
const MIME_TYPES = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp'
};

// Same encoder as the Card Images exporter, so images match user exports byte
// for byte. Card Magician builds since 731fc693 encode on worker threads
// (ExportArtifact.encodeCanvas, the same bytes as toDataURL for JPEG); older
// builds encode with toDataURL here, decoding the base64 directly: fetching
// the data URL costs about as much as encoding the image.
async function encodeCanvas(canvas, type, quality) {
    if (typeof ExportArtifact.encodeCanvas === 'function')
        return ExportArtifact.encodeCanvas(canvas, type, quality);
    const dataUrl = canvas.toDataURL(type, quality);
    if (typeof Uint8Array.fromBase64 === 'function')
        return Uint8Array.fromBase64(dataUrl.slice(dataUrl.indexOf(',') + 1));
    const response = await fetch(dataUrl);
    return new Uint8Array(await response.arrayBuffer());
}

// An image whose encoding has already started. Builds that save artifacts in
// the background (6a94f3ed) write it while the next card renders.
class EncodingArtifact extends ExportArtifact {
    constructor(encoding) {
        super();
        this.encoding = encoding;
    }

    get savesInBackground() {
        return true;
    }

    toBuffer() {
        return this.encoding;
    }
}

function faceFileName(baseCard, faceKey) {
    const hasBackFace = Object.hasOwn(baseCard, 'back');
    return hasBackFace ? `${baseCard.baseName} - ${faceKey}` : baseCard.baseName;
}

// Lets errors raised while the card rendered (unhandled rejections, error
// events) be dispatched before the recording stops.
function settle() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

function countFace() {
    globalThis.mtgrrExportedFaces = (globalThis.mtgrrExportedFaces ?? 0) + 1;
}

// The harness gives each card its own set symbol (card.mtgrr.symbol) so that
// one project can show many symbols. The Rarity module reads the project's
// symbol when the card renders, so setting it before the sheet renders gives
// the image a project using that symbol would export.
function useCardSymbol(sheet) {
    const symbol = sheet.cards[0]?.card.baseCard.mtgrr?.symbol;
    if (symbol) activeProject.symbol = symbol;
}

// Project settings a card renders with (card.mtgrr.project), such as where
// the footer puts the rarity and which cards get a stamp. Settings a card leaves out go back to their
// defaults, so one card's settings don't carry over to the next.
const PROJECT_DEFAULTS = { rarityOrder: 'before', stampBehavior: 'raresHolo' };

function useCardProject(sheet) {
    const settings = sheet.cards[0]?.card.baseCard.mtgrr?.project ?? {};
    for (const [key, fallback] of Object.entries(PROJECT_DEFAULTS))
        activeProject[key] = settings[key] ?? fallback;
}

export default class MtgrrLabelExporter extends CardMagicianExporter {
    saveOutputs = true;

    static get options() {
        return [{
            id: 'imageType',
            label: 'Image Type',
            type: 'select',
            options: [
                { id: 'jpg', name: 'JPG' },
                { id: 'png', name: 'PNG' },
                { id: 'webp', name: 'WEBP' }
            ]
        }, {
            id: 'quality',
            label: 'Image Quality',
            default: '0.92'
        }, {
            id: 'scale',
            label: 'Scale',
            default: '2'
        }];
    }

    get imageType() {
        return this.config.imageType || 'jpg';
    }

    get quality() {
        return parseFloat(this.config.quality);
    }

    get scale() {
        return parseFloat(this.config.scale) || 2;
    }

    // The harness puts one card on each sheet, so a card that fails to render
    // is reported on its own instead of aborting the whole export.
    async *transform(sheet) {
        installRecorder();
        useCardSymbol(sheet);
        useCardProject(sheet);
        const outputs = sheet.cardOutputs({ scale: this.scale });
        for (let index = 0; ; index++) {
            const recording = startRecording();
            const step = await outputs.next().catch(error => ({ error }));
            await settle();
            stopRecording();
            if (step.error) return yield* this.failureOutputs(sheet, step.error, recording);
            if (step.done) return;
            const cardElement = sheet.cardsContainer.children[index];
            yield* this.faceOutputs(step.value, recording, cardElement);
        }
    }

    async *failureOutputs(sheet, error, recording) {
        log('export').warn('MTGRR: card failed to render', error);
        for (const { card, faceKey } of sheet.cards) {
            const baseCard = card.baseCard;
            const failure = {
                schema: SCHEMA,
                card: { baseName: baseCard.baseName, faceKey },
                error: { message: error.message, stack: error.stack },
                errors: recording.errors
            };
            const name = faceFileName(baseCard, faceKey);
            yield { filePath: `${name}.error.json`, artifact: new BufferArtifact(JSON.stringify(failure)) };
        }
    }

    async *faceOutputs({ card, cardCanvas }, recording, cardElement) {
        const baseCard = card.card.baseCard;
        const name = faceFileName(baseCard, card.faceKey);
        const imageFile = `${name}.${this.imageType}`;
        // The canvas is copied before encodeCanvas first awaits, so the label
        // is measured while the image encodes.
        const encoding = encodeCanvas(cardCanvas, MIME_TYPES[this.imageType], this.quality);
        encoding.catch(() => {});
        const label = {
            schema: SCHEMA,
            card: {
                baseName: baseCard.baseName,
                faceKey: card.faceKey,
                template: baseCard[card.faceKey]?.template ?? null,
                symbol: baseCard.mtgrr?.symbolId ?? null,
                project: Object.fromEntries(Object.keys(PROJECT_DEFAULTS).map(key => [key, activeProject[key]]))
            },
            image: {
                file: imageFile,
                type: this.imageType,
                quality: this.quality,
                scale: this.scale,
                width: cardCanvas.width,
                height: cardCanvas.height
            },
            modules: measureModules(cardElement, this.scale),
            ...recording.result(cardCanvas),
            whitespace: visibleWhitespace(cardElement)
        };
        yield { filePath: imageFile, artifact: new EncodingArtifact(encoding) };
        yield { filePath: `${name}.json`, artifact: new BufferArtifact(JSON.stringify(label)) };
        countFace();
    }
}
