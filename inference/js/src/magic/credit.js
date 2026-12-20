import { SAME_ROW_EM, byPosition, rowText } from './assembleText.js';

const CREDIT_LABEL = /^Illus\.\s*/u;
const CREDIT_LABEL_TEMPLATES = 'magic/Classic/';
const CREDIT_GAP_EM = 3;

function sameRow(line, other) {
    const em = Math.min(line.em, other.em);
    return Math.abs(line.baseline - other.baseline) < SAME_ROW_EM * em;
}

function firstCredit(row) {
    const credit = row.slice(0, 1);
    for (const line of row.slice(1)) {
        const last = credit.at(-1);
        if (line.left - last.right > CREDIT_GAP_EM * Math.min(line.em, last.em)) break;
        credit.push(line);
    }
    return credit;
}

export function illustrator(lines, template) {
    const credits = byPosition(lines.filter(line => line.region === 'illustrator'));
    if (!credits.length) return null;
    const row = credits.filter(line => sameRow(line, credits[0]))
        .sort((a, b) => a.left - b.left);
    const text = rowText(firstCredit(row));
    const shown = template.startsWith(CREDIT_LABEL_TEMPLATES)
        ? text.replace(CREDIT_LABEL, '')
        : text;
    return shown.trim() || null;
}
