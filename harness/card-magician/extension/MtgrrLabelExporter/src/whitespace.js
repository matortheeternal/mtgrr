// Lists the visible whitespace-only text nodes inside card modules.
//
// cardToCanvas skips text nodes that are only whitespace, so the spaces between
// symbols and neighbouring text never reach fillText. They are part of the text
// a reader sees, so they are recorded from the DOM instead.
import { describe } from './recorder.js';

function* textNodes(node) {
    if (node.nodeType === Node.TEXT_NODE) {
        yield node;
        return;
    }
    if (node.shadowRoot) yield* textNodes(node.shadowRoot);
    for (const child of node.childNodes) yield* textNodes(child);
}

function isVisible(textNode) {
    const element = textNode.parentElement ?? textNode.getRootNode().host;
    return Boolean(element?.checkVisibility());
}

function isWhitespace(textNode) {
    return textNode.data.length > 0 && !textNode.data.trim();
}

export function visibleWhitespace(cardElement) {
    if (!cardElement?.shadowRoot) return [];
    const spaces = [];
    for (const textNode of textNodes(cardElement.shadowRoot)) {
        if (!isWhitespace(textNode) || !isVisible(textNode)) continue;
        const { module, render, subcard, path, order } = describe(textNode);
        if (module) spaces.push({ module, render, subcard, path, order });
    }
    return spaces;
}
