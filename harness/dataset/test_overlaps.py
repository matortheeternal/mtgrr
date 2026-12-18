import unittest

from overlaps import flagged_images, overlapping

UPRIGHT = [1, 0, 0, 1, 0, 0]


def line(text, left, right, baseline, size=20, region='Text/rules', image='a.png'):
    return {'image': image, 'region': region, 'text': text, 'fontSize': size, 'matrix': UPRIGHT,
            'box': [left, baseline - size, right, baseline + 0.35 * size]}


def symbols(text, left, right, top, bottom, region='Cost', image='a.png'):
    return {'image': image, 'region': region, 'text': text, 'fontSize': None, 'matrix': UPRIGHT,
            'box': [left, top, right, bottom]}


class OverlapTest(unittest.TestCase):
    def test_a_name_run_into_the_mana_cost_overlaps(self):
        name = line('Ashenby, Scourge of Crops', 50, 460, 80, size=40, region='Name')
        cost = symbols('{2}{B/G}', 440, 600, 45, 85)
        self.assertEqual(len(overlapping([name, cost])), 1)

    def test_a_name_ending_before_the_cost_does_not(self):
        name = line('Bear', 50, 200, 80, size=40, region='Name')
        cost = symbols('{1}{G}', 500, 600, 45, 85)
        self.assertEqual(overlapping([name, cost]), [])

    def test_tightly_set_rules_lines_do_not_overlap(self):
        # Line spacing of 1.0 em: the boxes overlap, the letter bodies don't.
        lines = [line('first line', 50, 400, 100), line('second line', 50, 400, 120)]
        self.assertEqual(overlapping(lines), [])

    def test_a_credit_run_into_the_pt_overlaps(self):
        credit = line('Illus. Games Workshop', 100, 520, 900, size=18, region='Footer:renderInfo/illustrator')
        pt = line('2/2', 500, 560, 902, size=30, region='PT:renderPT')
        self.assertEqual(len(overlapping([credit, pt])), 1)

    def test_flagged_images_groups_by_image(self):
        lines = [line('x', 0, 100, 50, image='a'), line('y', 50, 150, 52, image='a'), line('z', 0, 100, 50, image='b')]
        self.assertEqual(list(flagged_images(lines)), ['a'])


if __name__ == '__main__':
    unittest.main()
