"""Unit tests for rules.py:  .venv/bin/python -m unittest discover -s training/layout -t ."""
import unittest

from training.layout.rules import battle_face, card_facts, facts, frame_color, framed_template

SEEN = {'renderer': 'card-magician', 'layout': 'normal', 'rarity': 'rare', 'indicator': [0] * 5, 'face': 'none'}


class CardFacts(unittest.TestCase):
    def test_family_decides_layout_and_template(self):
        found = card_facts({'family': 'sagaCreature', 'template': 'magic/M15/SagaCreature'}, SEEN)
        self.assertEqual((found['layout'], found['template']), ('saga', 'magic/M15/SagaCreature'))
        self.assertIsNone(found['colorIndicator'])

    def test_face_symbol_makes_a_double_faced_layout(self):
        found = card_facts({'family': 'walker', 'template': 'magic/M15/Walker'}, {**SEEN, 'face': 'modal_back'})
        self.assertEqual((found['layout'], found['template'], found['faceSymbol']),
                         ('modal', 'magic/M15/Walker', 'modal_back'))

    def test_rotated_layout_comes_from_the_image(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, {**SEEN, 'layout': 'room'})
        self.assertEqual((found['layout'], found['template']), ('room', 'magic/M15/Room'))

    def test_battle_comes_from_the_image(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'},
                           {**SEEN, 'layout': 'battle', 'renderer': 'mse', 'face': 'battle'})
        self.assertEqual((found['layout'], found['template'], found['sourceTemplate']),
                         ('battle', 'magic/M15/Battle', 'mse/m15-mainframe-battles'))

    def test_rotated_layouts_take_the_renderers_source_template(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'},
                           {**SEEN, 'layout': 'split', 'renderer': 'mse'})
        self.assertEqual(found['sourceTemplate'], 'mse/m15-split-fusable')

    def test_frame_color_of_card_magician_frames(self):
        flags = [1, 0, 0, 0, 0, 0, 0, 0, 0]
        self.assertEqual(card_facts({'family': 'main', 'template': 'magic/M15/Main'},
                                    {**SEEN, 'frameColor': flags})['frameColor'], 'w')
        self.assertIsNone(card_facts({'family': 'main', 'template': 'magic/M15/Main'},
                                     {**SEEN, 'renderer': 'mse', 'frameColor': flags})['frameColor'])

    def test_m20_helper_cards_and_spotlight_maps(self):
        def helper(baseline, typed=False, emblem_type=False, **seen):
            line_facts = {'family': 'main', 'template': 'magic/M15/Main', 'nameCentred': True,
                          'typed': typed, 'emblemType': emblem_type, 'nameBaseline': baseline}
            found = card_facts(line_facts, {**SEEN, 'frame': 'M20', **seen})
            return found['layout'], found['template']
        self.assertEqual(helper(57), ('archetypes', 'magic/M20/Archetypes'))
        self.assertEqual(helper(200), ('reminder', 'magic/M20/Mechanic'))
        self.assertEqual(helper(804), ('reminder', 'magic/M20/MechanicEmblem'))
        self.assertEqual(helper(98, True, True), ('emblem', 'magic/M20/Emblem'))
        self.assertEqual(helper(84, True, frame=None, face='night'), ('transform', 'magic/Spotlight/Map'))
        self.assertEqual(helper(94, True, frame=None, face='night'), ('transform', 'magic/M15/Main'))
        walker = {'family': 'walker', 'template': 'magic/M15/Walker', 'nameCentred': True, 'typed': True,
                  'emblemType': False, 'nameBaseline': 84}
        self.assertEqual(card_facts(walker, {**SEEN, 'face': 'night'})['template'], 'magic/M15/Walker')
        token = {**walker, 'family': 'token', 'template': 'magic/M15/Token'}
        self.assertEqual(card_facts(token, {**SEEN, 'face': 'night'})['template'], 'magic/Spotlight/Map')

    def test_transforming_battle_and_back_triangle(self):
        def name(left):
            return [{'region': 'name', 'baseline': 90, 'left': left, 'right': 500}]
        self.assertTrue(battle_face(name(200)))
        self.assertFalse(battle_face(name(144)))
        back = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, {**SEEN, 'face': 'back_triangle'})
        self.assertEqual(back['layout'], 'transform')

    def test_no_frame_color_on_the_clear_frame(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'},
                           {**SEEN, 'clear': 1, 'frameColor': [0] * 9})
        self.assertIsNone(found['frameColor'])


class FrameColor(unittest.TestCase):
    def test_override_strings(self):
        cases = {'w': [1, 0, 0, 0, 0, 0, 0, 0, 0], 'wu': [1, 1, 0, 0, 0, 1, 0, 0, 0],
                 'wuh': [1, 1, 0, 0, 0, 0, 1, 0, 0], 'm': [0, 0, 0, 0, 0, 1, 0, 0, 0],
                 'a': [0, 0, 0, 0, 0, 0, 0, 0, 1], 'bl': [0, 0, 1, 0, 0, 0, 0, 1, 0],
                 'ml': [0, 0, 0, 0, 0, 1, 0, 1, 0], 'c': [0] * 9}
        for expected, flags in cases.items():
            self.assertEqual(frame_color(flags), expected)
        self.assertIsNone(frame_color(None))

    def test_renderer_source_template(self):
        mse = {**SEEN, 'renderer': 'mse'}
        found = card_facts({'family': 'adventure', 'template': 'magic/M15/Adventure'}, mse)
        self.assertEqual((found['template'], found['sourceTemplate']), ('magic/M15/Adventure', 'mse/m15-adventure'))
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, mse)
        self.assertEqual(found['sourceTemplate'], 'mse/m15-altered')

    def test_tall_token_with_a_face_symbol_is_a_double_faced_card(self):
        lines = [{'region': 'name', 'text': 'Caroline, Faithful Assistant', 'baseline': 94, 'left': 120, 'right': 620, 'em': 30},
                 {'region': 'type', 'text': 'Legendary Creature — Human', 'baseline': 628, 'left': 64, 'right': 400, 'em': 30}]
        line_facts = facts(lines)
        self.assertEqual((line_facts['family'], line_facts['tallToken']), ('token', True))
        found = card_facts(line_facts, {**SEEN, 'face': 'night'})
        self.assertEqual((found['layout'], found['template']), ('transform', 'magic/M15/Main'))
        self.assertEqual(card_facts(line_facts, SEEN)['template'], 'magic/M15/Token')

    def test_the_m20_frame_draws_only_tokens(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, {**SEEN, 'frame': 'M20'})
        self.assertEqual((found['layout'], found['template'], found['frame']), ('token', 'magic/M15/Token', 'M20'))

    def test_frame_style_names_the_template(self):
        self.assertEqual(framed_template('magic/M15/Main', 'Classic'), 'magic/Classic/Main')
        self.assertEqual(framed_template('magic/M15/Token', 'M20'), 'magic/M20/Token')
        self.assertEqual(framed_template('magic/M15/Adventure', 'Classic'), 'magic/M15/Adventure')  # no Classic one
        self.assertEqual(framed_template('magic/M15/Main', None), 'magic/M15/Main')

    def test_indicator_colors_in_wubrg_order(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, {**SEEN, 'indicator': [1, 0, 0, 0, 1]})
        self.assertEqual(found['colorIndicator'], ['W', 'G'])


class Facts(unittest.TestCase):
    def test_a_land_with_a_flavor_line_read_as_rules(self):
        lines = [{'region': 'name', 'text': 'Island', 'baseline': 94, 'left': 64, 'right': 160, 'em': 30},
                 {'region': 'type', 'text': 'Basic Land — Island', 'baseline': 628, 'left': 64, 'right': 330, 'em': 30},
                 {'region': 'flavor', 'text': '“He stood before', 'baseline': 768, 'left': 60, 'right': 600, 'em': 30},
                 {'region': 'rules', 'text': 'must hold strongly', 'baseline': 842, 'left': 66, 'right': 600, 'em': 30}]
        self.assertEqual(facts(lines)['family'], 'land')
        lines[2], lines[3] = {**lines[3], 'baseline': 768}, {**lines[2], 'baseline': 842}  # rules, then flavor
        self.assertEqual(facts(lines)['family'], 'main')

    def test_level_labels_make_a_leveler(self):
        lines = [{'region': 'name', 'text': 'Champion', 'baseline': 94, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'type', 'text': 'Creature', 'baseline': 628, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'rules', 'text': 'Haste', 'baseline': 681, 'left': 66, 'right': 122, 'em': 22},
                 {'region': 'rules', 'text': 'LEVEL', 'baseline': 790, 'left': 71, 'right': 111, 'em': 15}]
        self.assertEqual(facts(lines)['family'], 'leveler')
        self.assertEqual(facts(lines[:3])['family'], 'main')

    def test_level_ranges_make_a_leveler_when_the_labels_are_misread(self):
        lines = [{'region': 'name', 'text': 'Doorman', 'baseline': 94, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'type', 'text': 'Creature', 'baseline': 628, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'rules', 'text': 'Level up {1}', 'baseline': 699, 'left': 66, 'right': 528, 'em': 32},
                 {'region': 'rules', 'text': 'evel', 'baseline': 790, 'left': 70, 'right': 112, 'em': 23},
                 {'region': 'rules', 'text': '2-5', 'baseline': 819, 'left': 66, 'right': 116, 'em': 31}]
        self.assertEqual(facts(lines)['family'], 'leveler')
        lines[2]['text'] = 'Roll a d20.'
        self.assertEqual(facts(lines)['family'], 'main')

    def test_classic_names_sit_lower_than_planeswalkers(self):
        def card(name_baseline, type_text='Creature', rules=True):
            lines = [{'region': 'name', 'text': 'A', 'baseline': name_baseline, 'left': 84, 'right': 300, 'em': 41},
                     {'region': 'type', 'text': type_text, 'baseline': 612, 'left': 78, 'right': 300, 'em': 32}]
            if rules:
                lines.append({'region': 'rules', 'text': 'Flying', 'baseline': 680, 'left': 96, 'right': 200, 'em': 31})
            return lines
        self.assertEqual(facts(card(82))['family'], 'main')  # Card Magician's Classic frame
        self.assertEqual(facts(card(77))['family'], 'walker')  # a planeswalker back face with no loyalty

    def test_tokens_have_centered_names(self):
        def card(left, right, type_baseline):
            return [{'region': 'name', 'text': 'Spirit', 'baseline': 94, 'left': left, 'right': right, 'em': 30},
                    {'region': 'type', 'text': 'Token Creature', 'baseline': type_baseline, 'left': 64, 'right': 400, 'em': 30}]
        self.assertEqual(facts(card(300, 450, 744))['family'], 'token')
        self.assertEqual(facts(card(300, 450, 624))['family'], 'token')  # a tall token
        self.assertEqual(facts(card(84, 666, 724))['family'], 'token')  # a Classic token's long name
        self.assertEqual(facts(card(64, 686, 628))['family'], 'main')  # a long name at the margin

    def test_a_land_with_no_text_is_laid_out_as_a_land(self):
        lines = [{'region': 'name', 'text': 'Swamp', 'baseline': 94, 'left': 64, 'right': 200, 'em': 30},
                 {'region': 'type', 'text': 'Basic Land — Swamp', 'baseline': 628, 'left': 64, 'right': 300, 'em': 30}]
        found = facts(lines)
        self.assertEqual((found['family'], found['template']), ('land', 'magic/M15/Main'))
        self.assertEqual(card_facts(found, SEEN)['layout'], 'land')
        lines[1]['baseline'] = 923  # Card Magician's textless land
        self.assertEqual(facts(lines)['template'], 'magic/M15/Land')
        lines.append({'region': 'rules', 'text': '{T}: Add {B}.', 'baseline': 690, 'left': 66, 'right': 200, 'em': 30})
        self.assertNotEqual(facts(lines)['family'], 'land')
        lines[1]['text'] = 'Token Land'
        self.assertNotEqual(facts(lines[:2])['family'], 'land')


if __name__ == '__main__':
    unittest.main()
