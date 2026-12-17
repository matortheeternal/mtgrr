// Fills MSE footers as designers' sets fill them, with the same choices as
// the Card Magician harness (card-magician/project/footer.js).
//
// MSE draws the set code, language and copyright from the set (one per
// batch here), and the rest per card: the collector number (typed, unless
// the set numbers cards itself), the illustrator, a designer credit
// ("additional credit"), a vorthos box (footnote) and a secondary copyright
// line (legal text).
import { sha256 } from '../../lib/hash.js';
import { footerFields } from '../../card-magician/project/footer.js';

const NUMBER_STYLES = ['0001', '001/099', '001', '1/99', '1', '0001/0099'];
const LANGUAGES = ['DE', 'FR', 'IT', 'ES', 'PT', 'JA', 'KO', 'RU'];
const COPYRIGHTS = [
    year => `™ & © ${year} Wizards of the Coast`,
    year => `© ${year} Wizards of the Coast LLC`,
    () => 'Not for sale',
    () => 'Custom card. Not affiliated with Wizards of the Coast.',
    () => 'Playtest card — not for sale'
];

function stream(key) {
    let hash = sha256(key);
    let offset = 0;
    let round = 0;
    return () => {
        if (offset + 8 > hash.length) {
            hash = sha256(`${key}:${++round}`);
            offset = 0;
        }
        const value = parseInt(hash.slice(offset, offset + 8), 16) / 2 ** 32;
        offset += 8;
        return value;
    };
}

const pick = (list, random) => list[Math.floor(random() * list.length)];

/**
 * A batch's set information: its code and language, copyright, and whether
 * MSE numbers the cards itself (else each card's typed number is drawn).
 * @param {string} key - What the choices are drawn from (seed and batch).
 * @param {string[]} setCodes - The batch's designs' set codes.
 */
export function setInfo(key, setCodes) {
    const random = stream(`mse-set:${key}`);
    const codes = setCodes.filter(code => /^[A-Z0-9]{2,5}$/.test(code));
    const year = 1993 + Math.floor(random() * 35);
    return {
        set_code: codes.length ? pick(codes, random) : 'CUS',
        set_language: random() < 0.85 ? 'EN' : pick(LANGUAGES, random),
        copyright: random() < 0.6 ? pick(COPYRIGHTS, random)(year) : '',
        automatic_copyright: 'true',
        rarity_codes: 'true',
        automatic_card_numbers: random() < 0.15 ? 'true' : 'false',
        card_number_style: pick(NUMBER_STYLES, random)
    };
}

/**
 * Footer fields of one card, in MSE's field names.
 * @param {object} design - A converted design (its front face's illustrator).
 * @param {string} key - What the choices are drawn from (seed and design).
 * @param {string[]} names - People to credit.
 */
export function cardFooter(design, key, names) {
    const { fields, fallback } = footerFields(design.card, key, names);
    const front = design.card.front;
    const illustrator = String(front.illustrator ?? '').trim() || fallback.illustrator;
    return {
        illustrator,
        custom_card_number: fields.collectorNumber ?? String(1 + Math.floor(stream(`mse-number:${key}`)() * 300)),
        ...(fields.designer ? { additional_credit: fields.designer } : {}),
        ...(fields.footnote ? { vorthos_box: fields.footnote } : {}),
        ...(fields.legalText ? { secondary_copyright: fields.legalText } : {})
    };
}
