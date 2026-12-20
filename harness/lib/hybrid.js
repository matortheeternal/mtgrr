// Hybrid mana symbols from their halves' color letters, in any order.
const COLORS = 'WUBRG';

// Asset names list a hybrid's halves in WUBRG order ("wg"), but symbols are
// written starting from the color the other one follows on the color wheel:
// {G/W}, {R/W}.
export function hybrid(key) {
    const halves = key.toUpperCase().split('');
    if (halves.length === 2 && halves.every(half => COLORS.includes(half))) {
        const [first, second] = halves.map(half => COLORS.indexOf(half));
        if ((second - first + 5) % 5 > 2) halves.reverse();
    }
    return `{${halves.join('/')}}`;
}
