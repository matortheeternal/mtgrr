"""Unit tests for rules.py:  .venv/bin/python -m unittest discover layout"""
import unittest

from rules import card_facts, facts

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
                         ('battle', 'magic/M15/Battle', 'magic/M15/Battle'))

    def test_indicator_colors_in_wubrg_order(self):
        found = card_facts({'family': 'main', 'template': 'magic/M15/Main'}, {**SEEN, 'indicator': [1, 0, 0, 0, 1]})
        self.assertEqual(found['colorIndicator'], ['W', 'G'])


class Facts(unittest.TestCase):
    def test_level_labels_make_a_leveler(self):
        lines = [{'region': 'name', 'text': 'Champion', 'baseline': 94, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'type', 'text': 'Creature', 'baseline': 628, 'left': 64, 'right': 300, 'em': 30},
                 {'region': 'rules', 'text': 'Haste', 'baseline': 681, 'left': 66, 'right': 122, 'em': 22},
                 {'region': 'rules', 'text': 'LEVEL', 'baseline': 790, 'left': 71, 'right': 111, 'em': 15}]
        self.assertEqual(facts(lines)['family'], 'leveler')
        self.assertEqual(facts(lines[:3])['family'], 'main')


if __name__ == '__main__':
    unittest.main()
