import unittest

from rules_flavor import flagged_images


def line(image, region, text, top=0):
    return {'image': image, 'region': region, 'text': text, 'box': [10, top, 200, top + 12]}


class FlaggedImages(unittest.TestCase):
    def test_rules_set_as_flavor(self):
        lines = [line('a', 'Name', 'Constant Growth'),
                 line('a', 'Text/flavor', 'Enchant creature', 10),
                 line('a', 'Text/flavor', 'At the beginning of your upkeep, put a', 22)]
        self.assertEqual(list(flagged_images(lines)), ['a'])

    def test_flavor_beside_rules_or_quoted_is_kept(self):
        lines = [line('b', 'Text/rules', 'Flying'),
                 line('b', 'Text/flavor', 'The stones whisper whenever the winds pass.', 20),
                 line('c', 'Text/flavor', '"Draw a card," she said.')]
        self.assertEqual(flagged_images(lines), {})

    def test_each_part_is_judged_by_itself(self):
        lines = [line('d', 'adventure.Text/rules', 'Draw a card.'),
                 line('d', 'Text/flavor', 'Enchant creature', 20)]
        self.assertEqual(flagged_images(lines), {'d': 'Enchant creature'})


if __name__ == '__main__':
    unittest.main()
