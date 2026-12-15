// Normalizes MSE symbol spellings found in EggHub exports to the notation Card
// Magician accepts, and validates them with mana-scribe, the parser Card
// Magician itself uses.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SYMBOL_PATTERN = /\{[^{}]*\}/g;

const REWRITES = [
    [/^\{([WUBRGC])([WUBRG])\}$/, '{$1/$2}'],
    [/^\{2([WUBRG])\}$/, '{2/$1}'],
    [/^\{([WUBRGC])P\}$/, '{H/$1}']
];

export async function loadManaScribe(cardMagicianRoot) {
    const entry = path.join(cardMagicianRoot, 'node_modules/mana-scribe/src/index.js');
    return import(pathToFileURL(entry).href);
}

function rewriteToken(token) {
    const upper = token.toUpperCase();
    const rewrite = REWRITES.find(([pattern]) => pattern.test(upper));
    return rewrite ? upper.replace(rewrite[0], rewrite[1]) : upper;
}

export default class SymbolNormalizer {
    constructor(manaScribe) {
        this.manaScribe = manaScribe;
    }

    isTextSymbol(token) {
        const parsed = this.manaScribe.ActivationCost.parse(token);
        return !parsed.remainingStr && parsed.toString(true).length > 0;
    }

    /**
     * Rewrites every {symbol} in rules text. Returns the rewritten text and the
     * tokens that are still not standard symbols.
     */
    normalizeText(text) {
        const invalid = [];
        const normalized = text.replace(SYMBOL_PATTERN, token => {
            const rewritten = rewriteToken(token);
            if (!this.isTextSymbol(rewritten)) invalid.push(token);
            return rewritten;
        });
        return { text: normalized, invalid };
    }

    /**
     * Returns the cost in Card Magician's short notation, or the invalid tokens.
     */
    normalizeCost(cost) {
        const tokens = cost.match(SYMBOL_PATTERN) ?? [];
        const rewritten = tokens.map(rewriteToken).join('');
        const leftover = cost.replace(SYMBOL_PATTERN, '').trim();
        const parsed = this.manaScribe.ManaCost.parse(rewritten);
        if (leftover || parsed.remainingStr) return { symbols: null, invalid: [cost] };
        return { symbols: parsed.toString(), invalid: [] };
    }
}
