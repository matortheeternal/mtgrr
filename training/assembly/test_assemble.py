"""Unit tests for assemble.py:  .venv/bin/python -m unittest discover -s training/assembly -t ."""
import unittest

from training.assembly.assemble import assemble, assemble_parts, glue, halves, illustrator, paragraphs, rarity

EM = 30


def line(text, baseline, region='rules', left=60, right=600, em=EM):
    return {'text': text, 'baseline': baseline, 'left': left, 'right': right, 'em': em, 'region': region}


def stack(texts, start, steps, region='rules', **kwargs):
    """Lines one below another; steps[i] is the step in em before texts[i + 1]."""
    result, baseline = [], start
    for index, text in enumerate(texts):
        result.append(line(text, baseline, region, **kwargs))
        if index < len(steps):
            baseline += steps[index] * kwargs.get('em', EM)
    return result


class Paragraphs(unittest.TestCase):
    def test_wraps_and_breaks(self):
        lines = stack(['Flying', 'When this creature enters,', 'draw a card.'], 600, [1.47, 0.97])
        self.assertEqual([[row['text'] for row in group] for group in paragraphs(lines)],
                         [['Flying'], ['When this creature enters,', 'draw a card.']])

    def test_overestimated_size_of_one_line(self):
        lines = stack(['first line', 'second line'], 600, [1.25])
        lines[0]['em'] = EM * 1.1
        self.assertEqual(len(paragraphs(lines)), 2)

    def test_same_baseline_joins_with_space_only_at_a_gap(self):
        lines = [line('{2/G}{2/U}', 422, left=389, right=433.8), line(':', 420, left=433.8, right=441.4),
                 line('Level 2', 419, left=606, right=682)]
        self.assertEqual(paragraphs(lines)[0][0]['text'], '{2/G}{2/U}: Level 2')


class Glue(unittest.TestCase):
    def test_space_by_default(self):
        self.assertEqual(glue('of each combat, this', 'creature deals'), ' ')

    def test_no_space_after_attached_hyphen_or_parenthesis(self):
        self.assertEqual(glue('target non-', 'Human creature'), '')
        self.assertEqual(glue('basic land type. (', '{T}: Add {W}'), '')
        self.assertEqual(glue('"Ward—', 'mill nine cards"'), '')

    def test_negative_number(self):
        self.assertEqual(glue('target creature gets -', 'X/-X until end'), '')
        self.assertEqual(glue('Repartee -', 'Whenever you cast'), ' ')

    def test_dash_run_into_next_word(self):
        self.assertEqual(glue('has flying and "Ward', '—Discard a card."'), '')
        self.assertEqual(glue('Favor of the Divine', '— {2}{W}: Creatures'), ' ')


class Assemble(unittest.TestCase):
    def test_main_card(self):
        lines = [line('Genegrafted Charger', 94, 'name', 64, 440), line('{2}{G}', 100, 'cost', 618, 692),
                 line('Creature — Beast Mutant', 629, 'type'), line('2/2', 974, 'pt', 612, 668),
                 *stack(['Trample', 'When this creature enters, put a +1/+1', 'counter on target creature.'],
                        688, [1.47, 0.97]),
                 line('"A quote."', 900, 'flavor'), line('pre text', 150, 'pre')]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual(fields['rulesText'],
                         'Trample\nWhen this creature enters, put a +1/+1 counter on target creature.')
        self.assertEqual((fields['name'], fields['manaCost'], fields['typeLine']),
                         ('Genegrafted Charger', '{2}{G}', 'Creature — Beast Mutant'))
        self.assertEqual((fields['power'], fields['toughness'], fields['flavorText']), ('2', '2', '"A quote."'))

    def test_type_pieces_far_apart_are_joined_with_a_dash(self):
        # MSE's m15-textless-land: "Basic Land" at the left of the type bar, "Forest" at the right.
        def typed(*pieces):
            return assemble([line(text, 880, 'type', left, right) for text, left, right in pieces],
                            'mse/m15-textless-land')['fields']['typeLine']
        self.assertEqual(typed(('Basic Land', 62, 260), ('Forest', 440, 560)), 'Basic Land — Forest')
        self.assertEqual(typed(('Creature', 64, 200), ('— Bear', 210, 300)), 'Creature — Bear')
        self.assertEqual(typed(('Creature —', 64, 220), ('Bear', 400, 470)), 'Creature — Bear')

    def test_leveler_bands(self):
        # Card Magician's geometry (Ghost Sigil Champion, cards 750 wide).
        def at(text, baseline, left, right, em=22, region='rules'):
            return line(text, baseline, region, left, right, em)
        lines = [at('Haste', 681, 66, 122), at('1/1', 716, 615, 667, 39, 'pt'),
                 at('Ambition (Whenever you cast a noncreature spell, put a', 724, 66, 563),
                 at('level counter on this creature.)', 746, 66, 329),
                 at('LEVEL', 790, 71, 111, 15), at('Haste', 811, 166, 242, 30), at('2/2', 811, 612, 669, 39),
                 at('1-2', 818, 72, 110, 30),
                 at('LEVEL', 896, 71, 111, 15), at('Menace, haste', 917, 166, 353, 30),
                 at('3/2', 917, 613, 669, 39), at('3+', 924, 74, 108, 30)]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual(fields['rulesText'], 'Haste\nAmbition (Whenever you cast a noncreature spell, put a level '
                         'counter on this creature.)\nLEVEL 1-2\n2/2\nHaste\nLEVEL 3+\n3/2\nMenace, haste')
        self.assertEqual((fields['power'], fields['toughness']), ('1', '1'))

    def test_leveler_band_text_above_its_label(self):
        # Three lines of band text start above the label (Ivy, a wider margin).
        def at(text, baseline, left, right, em=22):
            return line(text, baseline, 'rules', left, right, em)
        lines = [at('Flying', 733, 96, 156), at('Whenever Ivy attacks, put a', 761, 210, 541, 28),
                 at('LEVEL', 768, 104, 156, 15), at('+1/+1 counter on another', 788, 210, 521, 28),
                 at('3/4', 791, 595, 654, 45), at('1-3', 805, 104, 156, 45),
                 at('target attacking creature.', 814, 210, 508, 28),
                 at('LEVEL', 854, 104, 156, 15), at('4/5', 877, 595, 654, 45), at('4+', 891, 111, 149, 45)]
        self.assertEqual(assemble(lines, 'magic/M15/Main')['fields']['rulesText'],
                         'Flying\nLEVEL 1-3\n3/4\nWhenever Ivy attacks, put a +1/+1 counter on another target '
                         'attacking creature.\nLEVEL 4+\n4/5')

    def test_leveler_bands_from_their_ranges_when_no_label_is_read(self):
        # The Doorman (Classic frame): the reader misses every small LEVEL
        # label, reading pieces of it, and one band's P/T also as a stray 4.
        def at(text, baseline, left, right, em, region='rules'):
            return line(text, baseline, region, left, right, em)
        lines = [at('Level up {1} ({1}: Put a level counter', 687, 96, 550, 32), at('2/2', 706, 594, 654, 47, 'pt'),
                 at('on this. Level up only as a sorcery.)', 717, 96, 540, 31),
                 at('When The Doorman', 759, 210, 486, 30), at('Vv', 768, 126, 158, 18), at('L', 769, 104, 116, 18),
                 at('deals damage to a player,', 788, 210, 536, 30), at('3/3', 791, 592, 654, 43),
                 at('2-5', 803, 100, 160, 35), at('draw a card.', 818, 210, 370, 31),
                 at('Menace', 844, 210, 292, 25), at('E', 853, 136, 150, 18, 'pre'), at('L', 854, 104, 126, 19),
                 at('When The Doorman deals', 876, 210, 482, 24), at('4', 875, 598, 612, 46),
                 at('4/4', 877, 602, 656, 46), at('6+', 890, 110, 148, 37),
                 at('damage to a player, draw a card.', 899, 210, 538, 24)]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual(fields['rulesText'], 'Level up {1} ({1}: Put a level counter on this. Level up only as a '
                         'sorcery.)\nLEVEL 2-5\n3/3\nWhen The Doorman deals damage to a player, draw a card.\n'
                         'LEVEL 6+\n4/4\nMenace\nWhen The Doorman deals damage to a player, draw a card.')
        self.assertEqual((fields['power'], fields['toughness']), ('2', '2'))

    def test_a_range_at_the_left_is_no_band_without_level_up(self):
        lines = [line('Roll a d20.', 700, left=66, right=300), line('1-9', 740, left=66, right=110),
                 line('Draw a card.', 740, left=130, right=400)]
        self.assertEqual(assemble(lines, 'magic/M15/Main')['fields']['rulesText'], 'Roll a d20.\n1-9 Draw a card.')

    def test_flavor_read_as_rules_below_the_flavor_is_flavor(self):
        # Spider Kin: a flavor-only card whose last line was read as rules.
        lines = [*stack(['“The spider hides all', 'manner of rituals and keeps our lost'], 838, [0.97], 'flavor'),
                 line('master from us.”', 911, 'rules'), line('1/3', 974, 'pt', 614, 668)]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertIsNone(fields['rulesText'])
        self.assertEqual(fields['flavorText'], '“The spider hides all manner of rituals and keeps our lost master from us.”')

    def test_one_line_read_as_flavor_in_the_rules_is_rules(self):
        lines = [*stack(['Flying', 'When this creature enters,', 'draw a card.'], 680, [1.47, 0.97]),
                 line('“A quote.”', 820, 'flavor')]
        lines[1]['region'] = 'flavor'
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual((fields['rulesText'], fields['flavorText']),
                         ('Flying\nWhen this creature enters, draw a card.', '“A quote.”'))

    def test_a_reminders_last_line_read_as_flavor_is_rules(self):
        lines = [*stack(['Flying', 'Crew 2 (Tap any number of untapped', 'creatures with total power'], 680, [1.47, 0.97]),
                 line('2 or more: it becomes a creature.)', 680 + 3.41 * EM, 'flavor')]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertIsNone(fields['flavorText'])
        self.assertTrue(fields['rulesText'].endswith('power 2 or more: it becomes a creature.)'))

    def test_a_column_left_of_the_flavor_keeps_its_rules(self):
        lines = [line('Page text', 700, left=66, right=350), line('“Main flavor.”', 690, 'flavor', 385, 690),
                 line('more page text', 729, left=66, right=350)]
        self.assertEqual(assemble(lines, 'magic/M15/Main')['fields']['rulesText'], 'Page text more page text')

    def test_flavor_keeps_a_poems_line_breaks(self):
        lines = [line('Flying', 680, right=200),
                 *stack(['Divine blood corrupts.', 'Divine blood consumes.', 'Welcome its unholy nature.'],
                        740, [0.97, 0.97], 'flavor', right=330),
                 line('a full line of rules text to set the column edge', 700, right=690)]
        lines[1]['right'], lines[2]['right'] = 300, 310
        self.assertEqual(assemble(lines, 'magic/M15/Main')['fields']['flavorText'],
                         'Divine blood corrupts.\nDivine blood consumes.\nWelcome its unholy nature.')

    def test_flavor_wraps_glue_as_rules_text_does(self):
        lines = [*stack(['“My sneezes are flame-', 'nados.”', '—Smolder'], 740, [0.97, 0.97], 'flavor')]
        lines[1]['right'] = 150
        self.assertEqual(assemble(lines, 'magic/M15/Main')['fields']['flavorText'], '“My sneezes are flame-nados.”\n—Smolder')

    def test_a_cost_read_into_the_name_is_the_mana_cost(self):
        lines = [line('Tracker of the Long Road {2}{G}', 94, 'name', 64, 696), line('Creature — Elf', 629, 'type')]
        fields = assemble(lines, 'cc/m15Regular')['fields']
        self.assertEqual((fields['name'], fields['manaCost']), ('Tracker of the Long Road', '{2}{G}'))

    def test_a_speck_beside_a_name_or_type_line_is_dropped(self):
        # A textured name bar: specks of the art behind it read as letters.
        lines = [line('Mechanize', 92, 'name', 64, 258, em=37.5), line('T', 93, 'name', 436, 478, em=38.7),
                 line('Instant', 625, 'type', 64, 174, em=34.2), line('n', 626, 'type', 208, 246, em=31.6)]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual((fields['name'], fields['typeLine']), ('Mechanize', 'Instant'))

    def test_a_short_word_split_from_its_line_is_kept(self):
        lines = [line('Creature —', 625, 'type', 64, 230, em=34), line('Elf', 626, 'type', 240, 290, em=34),
                 line('Ox', 92, 'name', 64, 110, em=37)]
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual((fields['name'], fields['typeLine']), ('Ox', 'Creature — Elf'))

    def test_straight_apostrophes_misread_are_mended(self):
        lines = stack(["target creature can ’t be blocked. It’s", "that source’'s controller's turn."], 700, [0.97])
        fields = assemble(lines, 'magic/M15/Main')['fields']
        self.assertEqual(fields['rulesText'], "target creature can’t be blocked. It’s that source’s controller's turn.")

    def test_walker_costs_go_before_their_ability(self):
        lines = [*stack(['Static ability that wraps', 'onto a second line.'], 685, [0.95], left=102),
                 *stack(['Up to one target creature can\'t block', 'this turn.'], 836, [0.95], left=138),
                 line('+1 :', 849, 'loyaltyCost', 58, 130, em=36),
                 line('Each opponent sacrifices a creature.', 914, left=138),
                 line('0', 914, 'loyaltyCost', 32, 42, em=36), line(':', 914, 'loyaltyCost', 60, 65, em=36)]
        self.assertEqual(assemble(lines, 'magic/M15/Walker')['fields']['rulesText'],
                         "Static ability that wraps onto a second line.\n"
                         "+1: Up to one target creature can't block this turn.\n"
                         "0: Each opponent sacrifices a creature.")

    def test_a_hyphen_in_a_cost_badge_reads_as_minus(self):
        lines = [line('Exile target creature.', 914, left=138), line('-3 :', 914, 'loyaltyCost', 58, 130, em=36),
                 line('Draw a card.', 990, left=138), line('−1 :', 990, 'loyaltyCost', 58, 130, em=36)]
        self.assertEqual(assemble(lines, 'magic/M15/Walker')['fields']['rulesText'],
                         '−3: Exile target creature.\n−1: Draw a card.')

    def test_classic_walker_abilities_without_space_between(self):
        # Seeker (Classic frame): abilities 0.92 em apart, as wrapped lines are.
        def at(text, baseline, right, region='rules', left=138, em=26):
            return line(text, baseline, region, left, right, em)
        lines = [at('Until your next turn, whenever one or more', 680, 623), at('+1', 713, 98, 'loyaltyCost', 58, 32),
                 at(':', 715, 134, 'loyaltyCost', 122, 40), at('creatures attack you, remove one.', 705, 400),
                 at('Look at the top two cards of your library. Put', 729, 637), at('0', 754, 87, 'loyaltyCost', 69, 32),
                 at(':', 756, 134, 'loyaltyCost', 122, 40), at('one of them into your hand.', 754, 432)]
        self.assertEqual(assemble(lines, 'magic/M15/Walker')['fields']['rulesText'],
                         '+1: Until your next turn, whenever one or more creatures attack you, remove one.\n'
                         '0: Look at the top two cards of your library. Put one of them into your hand.')

    def test_adventure_page_is_its_own_part(self):
        lines = [line('Zooble', 94, 'name', 64, 186), line('{3}', 100, 'cost', 656, 692),
                 line('Legendary Creature — Avatar', 629, 'type', 64, 510),
                 *stack(['Whenever you cast', 'a noncreature spell.'], 688.6, [0.97], left=404, right=680),
                 line('Therapy', 694, 'name', 64, 171), line('{1}', 700, 'cost', 326, 358),
                 line('Instant — Adventure', 740, 'type', 64, 332),
                 *stack(['Draw a card, then', 'discard a card.'], 854, [0.97], left=64, right=327),
                 line('3/3', 974, 'pt', 613, 668)]
        result = assemble(lines, 'magic/M15/Adventure')
        self.assertEqual(assemble(lines, 'mse/m15-adventure'), result)
        self.assertEqual(result['fields']['rulesText'], 'Whenever you cast a noncreature spell.')
        self.assertEqual(result['fields']['power'], '3')
        adventure = result['parts']['adventure']
        self.assertEqual((adventure['name'], adventure['manaCost'], adventure['typeLine'], adventure['rulesText']),
                         ('Therapy', '{1}', 'Instant — Adventure', 'Draw a card, then discard a card.'))

    def test_reversed_adventure_page_is_on_the_right(self):
        # CR05 Erk (Card Magician's reversed frame), with its main flavor text.
        lines = [line('Erk', 94, 'name', 64, 486), line('Creature — Wizard', 629, 'type', 64, 510),
                 *stack(['Whenever you cast', 'a noncreature spell.'], 686, [0.97], left=78, right=365),
                 line('Tomefaire', 690, 'name', 390, 522), line('{R}', 696, 'cost', 640, 670),
                 line('Instant — Skill', 740, 'type', 390, 600),
                 *stack(['Exile the top card of', 'your library.'], 790, [0.97], left=390, right=680),
                 *stack(['“For years, I’ve', 'studied.”'], 845, [0.97], 'flavor', left=78, right=300),
                 line('2/4', 974, 'pt', 613, 668)]
        result = assemble(lines, 'magic/M15/Adventure')
        self.assertEqual((result['fields']['rulesText'], result['fields']['flavorText']),
                         ('Whenever you cast a noncreature spell.', '“For years, I’ve studied.”'))
        adventure = result['parts']['adventure']
        self.assertEqual((adventure['name'], adventure['manaCost'], adventure['typeLine'], adventure['rulesText']),
                         ('Tomefaire', '{R}', 'Instant — Skill', 'Exile the top card of your library.'))

    def test_saga_chapters_are_numbered_in_order(self):
        lines = stack(['Draw a card.', 'Scry 2.', 'Exile this Saga.'], 300, [2.0, 2.0])
        self.assertEqual(assemble(lines, 'magic/M15/Saga')['fields']['rulesText'],
                         'I — Draw a card.\nII — Scry 2.\nIII — Exile this Saga.')

    def test_stacked_badges_are_spaced_by_renderer(self):
        # MSE stacks one chapter's badges 0.18 badge heights apart, which in
        # Card Magician would be two chapters' badges.
        badge = 68
        lines = [line('I', 442, 'chapter', 28, 88, em=badge), line('II', 522, 'chapter', 28, 88, em=badge),
                 line('III', 742, 'chapter', 28, 88, em=badge),
                 *stack(['Draw a card.'], 490, []), *stack(['Scry 2.'], 718, [])]
        self.assertEqual(assemble(lines, 'mse/m15-saga')['fields']['rulesText'],
                         'I, II — Draw a card.\nIII — Scry 2.')
        self.assertEqual(assemble(lines, 'magic/M15/Saga')['fields']['rulesText'],
                         'I — \nII — Draw a card.\nIII — Scry 2.')


class Reminders(unittest.TestCase):
    STANDARD = '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after {}.)'

    def saga(self, reminder, template='magic/M15/Saga'):
        badge = 68
        return [*stack([reminder], 200, [], region='pre'),
                line('I', 320, 'chapter', 28, 88, em=badge), line('II', 460, 'chapter', 28, 88, em=badge),
                *stack(['Draw a card.'], 300, []), *stack(['Scry 2.'], 440, []),
                line('Enchantment Creature — Saga Spirit', 834, 'type')]

    def test_the_templates_own_reminder_is_not_pretext(self):
        fields = assemble(self.saga(self.STANDARD.format('II')), 'magic/M15/Saga')['fields']
        self.assertIsNone(fields['preText'])
        self.assertEqual(fields['rulesText'], 'I — Draw a card.\nII — Scry 2.')

    def test_spacing_does_not_make_a_reminder_the_cards_own(self):
        reminder = self.STANDARD.format('II').replace('Saga ', 'Saga  ')
        self.assertIsNone(assemble(self.saga(reminder), 'magic/M15/Saga')['fields']['preText'])

    def test_a_reminder_naming_another_chapter_is_the_cards_own(self):
        reminder = self.STANDARD.format('III')
        self.assertEqual(assemble(self.saga(reminder), 'magic/M15/Saga')['fields']['preText'], reminder)

    def test_a_custom_reminder_is_pretext(self):
        self.assertEqual(assemble(self.saga('Read ahead'), 'magic/M15/Saga')['fields']['preText'], 'Read ahead')

    def test_class_reminder(self):
        lines = [*stack(['(Gain the next level as a sorcery', 'to add its ability.)'], 200, [0.97], region='pre'),
                 *stack(['Creatures you control get +1/+0.'], 300, [])]
        self.assertIsNone(assemble(lines, 'magic/M15/Class')['fields']['preText'])
        lines[0]['text'] = '(Level up as a sorcery'
        self.assertEqual(assemble(lines, 'magic/M15/Class')['fields']['preText'],
                         '(Level up as a sorcery to add its ability.)')

    def test_the_mechanic_subtitle_is_pretext(self):
        lines = [*stack(['Reminder'], 200, [], region='pre'), *stack(['You can mark a creature.'], 500, [])]
        self.assertEqual(assemble(lines, 'magic/M20/Mechanic')['fields']['preText'], 'Reminder')

    def test_saga_creature_text_below_the_type_line_is_posttext(self):
        lines = [*self.saga(self.STANDARD.format('II')), line('Flying', 900, left=200, right=300)]
        fields = assemble(lines, 'magic/M15/SagaCreature')['fields']
        self.assertEqual(fields['postText'], 'Flying')
        self.assertEqual(fields['rulesText'], 'I — Draw a card.\nII — Scry 2.')
        self.assertIsNone(assemble(lines, 'magic/M15/Saga')['fields']['postText'])


def footer(region, text, baseline=1000):
    return {'region': region, 'text': text, 'baseline': baseline, 'left': 40, 'right': 120, 'em': 14}


class Rarity(unittest.TestCase):
    def test_footer_letter_wins_over_the_symbol(self):
        found = rarity([footer('rarity', 'U'), footer('number', '0123')], 'rare', 0.99)
        self.assertEqual((found['rarity'], found['from'], found['uncertain']), ('uncommon', 'footer', False))

    def test_letter_run_into_the_collector_number(self):
        for text, expected in [('U 92/190', 'uncommon'), ('028/043R', 'rare'), ('M 7', 'mythic'),
                               ('T 0012', 'token'), ('12★ S', 'special')]:
            found = rarity([footer('number', text)], 'common', 0.5)
            self.assertEqual((found['rarity'], found['from']), (expected, 'number'), text)

    def test_number_without_a_letter_falls_back_to_the_symbol(self):
        for text in ['092/190', 'CR-12', 'A12', 'RC']:
            found = rarity([footer('number', text)], 'rare', 0.95)
            self.assertEqual((found['rarity'], found['from'], found['uncertain']), ('rare', 'symbol', False), text)

    def test_unsure_symbol_is_uncertain(self):
        found = rarity([], 'mythic', 0.6)
        self.assertEqual((found['rarity'], found['from'], found['uncertain']), ('mythic', 'symbol', True))
        self.assertFalse(rarity([], 'mythic')['uncertain'])
        self.assertEqual(rarity([])['rarity'], None)

    def test_unprinted_rarity_of_tokens_and_basic_lands(self):
        self.assertEqual(rarity([], 'common', 0.99, 'token')['rarity'], 'token')
        self.assertEqual(rarity([], 'common', 0.99, 'land', 'Basic Land — Forest')['rarity'], 'land')
        self.assertEqual(rarity([], 'rare', 0.99, 'land', 'Land — Desert')['rarity'], 'rare')
        self.assertEqual(rarity([footer('rarity', 'C')], 'rare', 0.99, 'token')['rarity'], 'common')

    def test_misread_footer_letter_is_skipped(self):
        found = rarity([footer('rarity', 'Ü'), footer('number', '5/9 R')], 'common', 0.99)
        self.assertEqual((found['rarity'], found['from']), ('rare', 'number'))


class Illustrator(unittest.TestCase):
    def test_credit_line(self):
        self.assertEqual(illustrator([footer('illustrator', 'Ota Pic'), footer('number', '0028')], 'magic/M15/Main'),
                         'Ota Pic')
        self.assertIsNone(illustrator([footer('number', '0028')], 'magic/M15/Main'))

    def test_classic_label_is_dropped(self):
        self.assertEqual(illustrator([footer('illustrator', 'Illus. Zao Li')], 'magic/Classic/Main'), 'Zao Li')
        self.assertEqual(illustrator([footer('illustrator', 'Illus. Steve Kane')], 'mse/m15-mainframe-tokens'),
                         'Illus. Steve Kane')

    def test_pieces_on_one_row_and_the_first_row(self):
        pieces = [{**footer('illustrator', 'Kev'), 'right': 70}, {**footer('illustrator', 'Walker'), 'left': 80},
                  footer('illustrator', 'Illus. Other', 1100)]
        self.assertEqual(illustrator(pieces, 'magic/Classic/Split'), 'Kev Walker')

    def test_one_half_of_a_split_card(self):
        halves = [footer('illustrator', 'Illus. Zao Li'), {**footer('illustrator', 'Illus. Zao Li'), 'left': 500, 'right': 580}]
        self.assertEqual(illustrator(halves, 'magic/Classic/Split'), 'Zao Li')
        self.assertEqual(illustrator([footer('illustrator', 'Illus. Illus. rk post')], 'magic/Classic/Token'),
                         'Illus. rk post')


if __name__ == '__main__':
    unittest.main()


class Halves(unittest.TestCase):
    def test_lines_split_at_the_right_name(self):
        lines = [line('Like', 100, 'name', left=40, right=120), line('Subscribe', 100, 'name', left=560, right=720),
                 line('Instant', 200, 'type', left=40, right=160), line('Instant', 200, 'type', left=560, right=680),
                 line('Draw a card.', 300, left=40, right=480), line('Scry 2.', 300, left=560, right=700)]
        left, right = halves(lines)
        self.assertEqual([row['text'] for row in left], ['Like', 'Instant', 'Draw a card.'])
        self.assertEqual([row['text'] for row in right], ['Subscribe', 'Instant', 'Scry 2.'])

    def test_parts_have_their_fields_and_the_card_none(self):
        result = assemble_parts({'top': [line('Subscribe', 100, 'name'), line('Scry 2.', 300)],
                                 'bottom': [line('Like', 100, 'name')]}, 'magic/M15/Split')
        self.assertEqual((result['parts']['top']['name'], result['parts']['top']['rulesText']), ('Subscribe', 'Scry 2.'))
        self.assertEqual(result['parts']['bottom']['name'], 'Like')
        self.assertIsNone(result['fields']['name'])


class Defense(unittest.TestCase):
    def test_battle_defense_from_its_own_region_or_the_loyalty_box(self):
        name = line('Invasion', 100, 'name')
        own = assemble([name, line('5', 900, 'defense', left=650, right=700)], 'magic/M15/Battle')
        self.assertEqual(own['fields']['defense'], '5')
        boxed = assemble([name, line('6', 900, 'loyalty', left=650, right=700)], 'mse/m15-mainframe-battles')
        self.assertEqual((boxed['fields']['defense'], boxed['fields']['loyalty']), ('6', None))
