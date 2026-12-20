import { describe, it } from 'node:test';
import { expect } from '../testing/expect.js';
import { assemble } from './assemble.js';
import { glue, paragraphs } from './assembleText.js';

const EM = 30;
const STANDARD_SAGA = '(As this Saga enters and after your draw step, '
    + 'add a lore counter. Sacrifice after {}.)';

function line(text, baseline, region = 'rules', left = 60, right = 600, em = EM) {
    return { text, baseline, left, right, em, region };
}

function stack(texts, start, steps, region = 'rules', opts = {}) {
    const em = opts.em ?? EM;
    const left = opts.left ?? 60;
    const right = opts.right ?? 600;
    const result = [];
    let baseline = start;
    texts.forEach((text, index) => {
        result.push(line(text, baseline, region, left, right, em));
        if (index < steps.length) baseline += steps[index] * em;
    });
    return result;
}

describe('Magic text assembly (assemble.js)', () => {
    describe('paragraphs', () => {
        it('wraps and breaks', () => {
            const lines = stack(
                ['Flying', 'When this creature enters,', 'draw a card.'],
                600, [1.47, 0.97]
            );
            expect(paragraphs(lines).map(g => g.map(r => r.text))).toEqual([
                ['Flying'],
                ['When this creature enters,', 'draw a card.']
            ]);
        });

        it('handles overestimated size of one line', () => {
            const lines = stack(['first line', 'second line'], 600, [1.25]);
            lines[0].em = EM * 1.1;
            expect(paragraphs(lines).length).toBe(2);
        });

        it('joins same baseline with space only at a gap', () => {
            const lines = [
                line('{2/G}{2/U}', 422, 'rules', 389, 433.8),
                line(':', 420, 'rules', 433.8, 441.4),
                line('Level 2', 419, 'rules', 606, 682)
            ];
            expect(paragraphs(lines)[0][0].text).toBe('{2/G}{2/U}: Level 2');
        });
    });

    describe('glue', () => {
        it('inserts space by default', () => {
            expect(glue('of each combat, this', 'creature deals')).toBe(' ');
        });

        it('omits space after attached hyphen or parenthesis', () => {
            expect(glue('target non-', 'Human creature')).toBe('');
            expect(glue('basic land type. (', '{T}: Add {W}')).toBe('');
            expect(glue('"Ward—', 'mill nine cards"')).toBe('');
        });

        it('handles negative numbers', () => {
            expect(glue('target creature gets -', 'X/-X until end')).toBe('');
            expect(glue('Repartee -', 'Whenever you cast')).toBe(' ');
        });

        it('handles dash run into next word', () => {
            expect(glue('has flying and "Ward', '—Discard a card."')).toBe('');
            expect(glue('Favor of the Divine', '— {2}{W}: Creatures')).toBe(' ');
        });
    });

    describe('assemble', () => {
        it('assembles a main card', () => {
            const lines = [
                line('Genegrafted Charger', 94, 'name', 64, 440),
                line('{2}{G}', 100, 'cost', 618, 692),
                line('Creature — Beast Mutant', 629, 'type'),
                line('2/2', 974, 'pt', 612, 668),
                ...stack([
                    'Trample',
                    'When this creature enters, put a +1/+1',
                    'counter on target creature.'
                ], 688, [1.47, 0.97]),
                line('"A quote."', 900, 'flavor'),
                line('pre text', 150, 'pre')
            ];
            const { fields } = assemble(lines, 'magic/M15/Main');
            expect(fields.rulesText).toBe(
                'Trample\nWhen this creature enters, '
                + 'put a +1/+1 counter on target creature.'
            );
            expect(fields.name).toBe('Genegrafted Charger');
            expect(fields.manaCost).toBe('{2}{G}');
            expect(fields.typeLine).toBe('Creature — Beast Mutant');
            expect(fields.power).toBe('2');
            expect(fields.toughness).toBe('2');
            expect(fields.flavorText).toBe('"A quote."');
        });

        it('splits a cost read into the name', () => {
            const lines = [
                line('Tracker of the Long Road {2}{G}', 94, 'name', 64, 696),
                line('Creature — Elf', 629, 'type')
            ];
            const { fields } = assemble(lines, 'cc/m15Regular');
            expect(fields.name).toBe('Tracker of the Long Road');
            expect(fields.manaCost).toBe('{2}{G}');
        });

        it('drops a speck beside a name or type line', () => {
            const lines = [
                line('Mechanize', 92, 'name', 64, 258, 37.5),
                line('T', 93, 'name', 436, 478, 38.7),
                line('Instant', 625, 'type', 64, 174, 34.2),
                line('n', 626, 'type', 208, 246, 31.6)
            ];
            const { fields } = assemble(lines, 'magic/M15/Main');
            expect(fields.name).toBe('Mechanize');
            expect(fields.typeLine).toBe('Instant');
        });

        it('keeps a short word split from its line', () => {
            const lines = [
                line('Creature —', 625, 'type', 64, 230, 34),
                line('Elf', 626, 'type', 240, 290, 34),
                line('Ox', 92, 'name', 64, 110, 37)
            ];
            const { fields } = assemble(lines, 'magic/M15/Main');
            expect(fields.name).toBe('Ox');
            expect(fields.typeLine).toBe('Creature — Elf');
        });

        it('mends misread straight apostrophes', () => {
            const lines = stack([
                'target creature can ’t be blocked. It’s',
                'that source’\'s controller\'s turn.'
            ], 700, [0.97]);
            const { fields } = assemble(lines, 'magic/M15/Main');
            expect(fields.rulesText).toBe(
                'target creature can’t be blocked. '
                + 'It’s that source’s controller\'s turn.'
            );
        });

        it('puts walker costs before their ability', () => {
            const lines = [
                ...stack(['Static ability that wraps', 'onto a second line.'],
                         685, [0.95], 'rules', { left: 102 }),
                ...stack(['Up to one target creature can\'t block', 'this turn.'],
                         836, [0.95], 'rules', { left: 138 }),
                line('+1 :', 849, 'loyaltyCost', 58, 130, 36),
                line('Each opponent sacrifices a creature.', 914, 'rules', 138),
                line('0', 914, 'loyaltyCost', 32, 42, 36),
                line(':', 914, 'loyaltyCost', 60, 65, 36)
            ];
            expect(assemble(lines, 'magic/M15/Walker').fields.rulesText).toBe(
                'Static ability that wraps onto a second line.\n'
                + '+1: Up to one target creature can\'t block this turn.\n'
                + '0: Each opponent sacrifices a creature.'
            );
        });

        it('reads a hyphen in a cost badge as minus', () => {
            const lines = [
                line('Exile target creature.', 914, 'rules', 138),
                line('-3 :', 914, 'loyaltyCost', 58, 130, 36),
                line('Draw a card.', 990, 'rules', 138),
                line('−1 :', 990, 'loyaltyCost', 58, 130, 36)
            ];
            expect(assemble(lines, 'magic/M15/Walker').fields.rulesText).toBe(
                '−3: Exile target creature.\n−1: Draw a card.'
            );
        });

        it('splits an adventure page into its own part', () => {
            const lines = [
                line('Zooble', 94, 'name', 64, 186),
                line('{3}', 100, 'cost', 656, 692),
                line('Legendary Creature — Avatar', 629, 'type', 64, 510),
                ...stack(['Whenever you cast', 'a noncreature spell.'],
                         688.6, [0.97], 'rules', { left: 404, right: 680 }),
                line('Therapy', 694, 'name', 64, 171),
                line('{1}', 700, 'cost', 326, 358),
                line('Instant — Adventure', 740, 'type', 64, 332),
                ...stack(['Draw a card, then', 'discard a card.'],
                         854, [0.97], 'rules', { left: 64, right: 327 }),
                line('3/3', 974, 'pt', 613, 668)
            ];
            const result = assemble(lines, 'magic/M15/Adventure');
            expect(result.fields.rulesText)
                .toBe('Whenever you cast a noncreature spell.');
            expect(result.fields.power).toBe('3');
            expect(result.parts.adventure.name).toBe('Therapy');
            expect(result.parts.adventure.manaCost).toBe('{1}');
            expect(result.parts.adventure.typeLine).toBe('Instant — Adventure');
            expect(result.parts.adventure.rulesText)
                .toBe('Draw a card, then discard a card.');
        });

        it('numbers saga chapters in order without badges', () => {
            const lines = stack(
                ['Draw a card.', 'Scry 2.', 'Exile this Saga.'], 300, [2.0, 2.0]
            );
            expect(assemble(lines, 'magic/M15/Saga').fields.rulesText).toBe(
                'I — Draw a card.\nII — Scry 2.\nIII — Exile this Saga.'
            );
        });

        it('spaces stacked saga badges by renderer', () => {
            const badge = 68;
            const lines = [
                line('I', 442, 'chapter', 28, 88, badge),
                line('II', 522, 'chapter', 28, 88, badge),
                line('III', 742, 'chapter', 28, 88, badge),
                ...stack(['Draw a card.'], 490, []),
                ...stack(['Scry 2.'], 718, [])
            ];
            expect(assemble(lines, 'mse/m15-saga').fields.rulesText).toBe(
                'I, II — Draw a card.\nIII — Scry 2.'
            );
            expect(assemble(lines, 'magic/M15/Saga').fields.rulesText).toBe(
                'I — \nII — Draw a card.\nIII — Scry 2.'
            );
        });
    });

    describe('reminders and postText', () => {
        function saga(reminder) {
            const badge = 68;
            return [
                ...stack([reminder], 200, [], 'pre'),
                line('I', 320, 'chapter', 28, 88, badge),
                line('II', 460, 'chapter', 28, 88, badge),
                ...stack(['Draw a card.'], 300, []),
                ...stack(['Scry 2.'], 440, []),
                line('Enchantment Creature — Saga Spirit', 834, 'type')
            ];
        }

        it('omits standard saga reminder and ignores spacing', () => {
            const standard = STANDARD_SAGA.replace('{}', 'II');
            expect(assemble(saga(standard), 'magic/M15/Saga').fields.preText).toBeNull();
            const spaced = standard.replace('Saga ', 'Saga  ');
            expect(assemble(saga(spaced), 'magic/M15/Saga').fields.preText).toBeNull();
        });

        it('keeps custom saga reminders as preText', () => {
            const wrongChapter = STANDARD_SAGA.replace('{}', 'III');
            expect(assemble(saga(wrongChapter), 'magic/M15/Saga').fields.preText)
                .toBe(wrongChapter);
            expect(assemble(saga('Read ahead'), 'magic/M15/Saga').fields.preText)
                .toBe('Read ahead');
        });

        it('keeps the Mechanic subtitle as preText', () => {
            const lines = [
                ...stack(['Reminder'], 200, [], 'pre'),
                ...stack(['You can mark a creature.'], 500, [])
            ];
            expect(assemble(lines, 'magic/M20/Mechanic').fields.preText).toBe('Reminder');
        });

        it('handles class reminders', () => {
            const lines = [
                ...stack(
                    ['(Gain the next level as a sorcery', 'to add its ability.)'],
                    200, [0.97], 'pre'
                ),
                ...stack(['Creatures you control get +1/+0.'], 300, [])
            ];
            expect(assemble(lines, 'magic/M15/Class').fields.preText).toBeNull();
            lines[0].text = '(Level up as a sorcery';
            expect(assemble(lines, 'magic/M15/Class').fields.preText)
                .toBe('(Level up as a sorcery to add its ability.)');
        });

        it('puts saga creature text below type line in postText', () => {
            const standard = STANDARD_SAGA.replace('{}', 'II');
            const lines = [...saga(standard), line('Flying', 900, 'rules', 200, 300)];
            const { fields } = assemble(lines, 'magic/M15/SagaCreature');
            expect(fields.postText).toBe('Flying');
            expect(fields.rulesText).toBe('I — Draw a card.\nII — Scry 2.');
            expect(assemble(lines, 'magic/M15/Saga').fields.postText).toBeNull();
        });
    });
});
