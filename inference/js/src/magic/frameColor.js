const COLORS = ['w', 'u', 'b', 'r', 'g'];
const FLAGS = ['h', 'm', 'l', 'a'];

export function frameColor(flags) {
    if (flags === null) return null;
    const colors = COLORS.filter((_, index) => Boolean(flags[index])).join('');
    const [gold, hybrid, land, artifact] = flags.slice(COLORS.length).map(Boolean);
    const twoColors = colors.length === 2;
    const marks = [hybrid && twoColors, gold && !twoColors && !hybrid, land, artifact];
    const marked = FLAGS.filter((_, index) => marks[index]).join('');
    return `${colors}${marked}` || 'c';
}
