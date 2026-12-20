"""Unit tests for extract.py:  .venv/bin/python -m unittest discover -s training/visual -t ."""
import unittest

from training.visual.extract import NAME_TO_TYPE, anchors, frame_of


def line(region, baseline):
    return {'region': region, 'baseline': baseline, 'left': 64, 'right': 300, 'em': 30}


class Anchors(unittest.TestCase):
    def test_first_lines_of_each_region(self):
        found = anchors([line('name', 94), line('type', 628), line('type', 700)], 1.0)
        self.assertEqual(found, {'name': 94, 'type': 628})

    def test_a_blank_type_line_sits_below_the_name(self):
        # Card Magician's watermark-only cards ("LANDFALL") print no type.
        self.assertEqual(anchors([line('name', 94)], 1.0), {'name': 94, 'type': 94 + NAME_TO_TYPE})
        self.assertEqual(anchors([], 1.0), {})



class Frames(unittest.TestCase):
    def test_frame_styles_of_templates(self):
        self.assertEqual([frame_of(t) for t in ('magic/Classic/Walker', 'magic/M20/Token', 'magic/M15/Main', 'mse/old-token',
                                                'mse/m15-saga', 'magic/Spotlight/Map', 'mse/new', 'cc/8th', None)],
                         ['Classic', 'M20', 'M15', 'Classic', 'M15', None, None, None, None])

if __name__ == '__main__':
    unittest.main()
