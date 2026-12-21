"""Unit tests for art.py:  .venv/bin/python -m unittest discover -s training/layout -t ."""
import unittest

import numpy as np
from PIL import Image

from training.layout.art import art_boxes, cut, visibility_for

CM = {'renderer': 'card-magician', 'layout': 'normal'}


def card(template, **extra):
    return {**CM, 'template': template, 'sourceTemplate': template, **extra}


def type_line(baseline):
    return {'region': 'type', 'baseline': baseline}


class ArtBoxes(unittest.TestCase):
    def test_template_box(self):
        self.assertEqual(art_boxes(card('magic/M15/Main'), []), [('artImage', [56, 116, 636, 469])])

    def test_a_tall_token_ends_above_its_type_line(self):
        [(_, box)] = art_boxes(card('magic/M15/Token'), [type_line(896)])
        self.assertEqual(box, [54, 118, 642, 740])

    def test_a_type_line_far_from_its_place_does_not_move_the_art(self):
        [(_, box)] = art_boxes(card('magic/M15/Token'), [type_line(300)])
        self.assertEqual(box, [54, 118, 642, 588])

    def test_clear_frame(self):
        [(_, box)] = art_boxes(card('magic/M15/Main'), [type_line(627)], clear=True)
        self.assertEqual(box, [30, 116, 690, 468])

    def test_split_halves(self):
        slots = [slot for slot, _ in art_boxes(card('magic/M15/Split', layout='split'), [])]
        self.assertEqual(slots, ['top.artImage', 'bottom.artImage'])

    def test_card_conjurer_boxes_follow_the_template_read(self):
        found = art_boxes({'renderer': 'card-conjurer', 'layout': 'normal', 'template': 'magic/M15/Saga',
                           'sourceTemplate': 'cc/m15Regular'}, [])
        self.assertEqual([round(v) for v in found[0][1]], [375, 118, 319, 759])


class Cut(unittest.TestCase):
    def test_the_cut_is_cropped_to_the_art_and_covered_corners_are_transparent(self):
        image = Image.new('RGB', (40, 40), (200, 10, 10))
        shown = np.full((10, 20), 255, np.uint8)
        shown[:, :5] = 0
        shown[:4, 5:9] = 0
        art = cut(image, [10, 10, 20, 10], shown)
        self.assertEqual(art.size, (11, 6))
        self.assertEqual(art.getpixel((0, 0)), (0, 0, 0, 0))
        self.assertEqual(art.getpixel((10, 5)), (200, 10, 10, 255))
        self.assertEqual(cut(image, [10, 10, 20, 10], shown, (0, 0, 0)).getpixel((0, 0)), (0, 0, 0, 255))

    def test_art_next_to_the_frame_is_left_out(self):
        image = Image.new('RGB', (40, 40), (200, 10, 10))
        shown = np.full((10, 20), 255, np.uint8)
        shown[:, :5] = 0
        art = cut(image, [10, 10, 20, 10], shown)
        self.assertEqual(art.size, (11, 6))
        self.assertEqual(art.getpixel((0, 3)), (200, 10, 10, 255))

    def test_nearest_measured_box(self):
        maps = {'magic/M15/Token': [(0, [54, 118, 642, 588], 'short'), (0, [54, 118, 642, 740], 'tall')]}
        self.assertEqual(visibility_for(maps, 'magic/M15/Token', 0, [54, 118, 642, 700]), 'tall')
        self.assertIsNone(visibility_for(maps, 'mse/m15-altered', 0, [58, 118, 632, 462]))


if __name__ == '__main__':
    unittest.main()
