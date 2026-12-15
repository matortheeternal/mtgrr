// Measures where each card part (module) sits on the exported image.

function round(value) {
    return Math.round(value * 1000) / 1000;
}

function boxOf(element, origin, scale) {
    const rect = element.getBoundingClientRect();
    return [
        (rect.left - origin.left) * scale,
        (rect.top - origin.top) * scale,
        rect.width * scale,
        rect.height * scale
    ].map(round);
}

export function measureModules(cardElement, scale) {
    const containers = cardElement?.shadowRoot?.querySelectorAll('module-container');
    if (!containers) return [];
    const origin = cardElement.getBoundingClientRect();
    return [...containers].map(container => ({
        module: container.getAttribute('module'),
        render: container.getAttribute('render'),
        subcard: container.getAttribute('subcard'),
        visible: container.checkVisibility(),
        box: boxOf(container, origin, scale)
    }));
}
