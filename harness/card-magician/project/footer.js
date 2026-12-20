// Fills the footer of Card Magician cards (lib/footer.js): a card sets only
// fields its template's form shows (a Classic footer has no designer or
// language). The label exporter applies the rarity character's place per
// card (card.mtgrr.project).
import { readFileSync } from 'node:fs';
import { footerFields, stream } from '../../lib/footer.js';

const SCHEMA = JSON.parse(readFileSync(new URL('../templates/templateOptions.json', import.meta.url), 'utf8'));

function shows(template, field) {
    return SCHEMA.templates[template]?.form.includes(field) ?? false;
}

/**
 * The card with footer fields on the faces whose template shows them, and
 * the project settings it renders with.
 * @returns {{card: object, project: object}}
 */
export function withFooter(card, designId, seed, names, rate = 1) {
    if (!rate || stream(`footer-rate:${seed}:${designId}`)() >= rate) return { card, project: {} };
    const { fields, fallback, project } = footerFields(card, `${seed}:${designId}`, names);
    const result = structuredClone(card);
    for (const faceKey of ['front', 'back']) {
        const face = result[faceKey];
        if (!face?.template) continue;
        for (const [field, value] of Object.entries(fallback)) {
            if (shows(face.template, field) && !String(face[field] ?? '').trim()) face[field] = value;
        }
        for (const [field, value] of Object.entries(fields)) {
            if (!shows(face.template, field)) continue;
            // A double-faced card's faces share a number, as a and b.
            face[field] = field === 'collectorNumber' && result.back && /^\d+$/.test(value)
                ? `${value}${faceKey === 'front' ? 'a' : 'b'}` : value;
        }
    }
    return { card: result, project };
}
