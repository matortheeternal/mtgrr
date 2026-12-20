"""Unit tests for extract.py:  .venv/bin/python -m unittest discover -s training/visual -t ."""
import unittest

from training.visual.extract import NAME_TO_TYPE, UNKNOWN, anchors, frame_colors, frame_of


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


def appearance(colors, template='magic/M15/Main', gold=False, hybrid=False, land=False, artifact=False,
               color_key='c', **styles):
    return {'colors': colors, 'gold': gold, 'hybrid': hybrid, 'land': land, 'artifact': artifact,
            'colorKey': color_key, 'template': template, 'styles': styles}


class FrameColors(unittest.TestCase):
    def test_what_the_frame_draws(self):
        self.assertEqual(frame_colors(appearance('wr', gold=True)), [1, 0, 0, 1, 0, 1, 0, 0, 0])
        self.assertEqual(frame_colors(appearance('wub', gold=True)), [0, 0, 0, 0, 0, 1, 0, 0, 0])
        self.assertEqual(frame_colors(appearance('g', frame='clear')), [0] * 9)
        self.assertEqual(frame_colors(appearance('g', frame='devoid')), [UNKNOWN] * 9)

    def test_classic_gold_covers_its_colors_and_artifact(self):
        classic = 'magic/Classic/Main'
        self.assertEqual(frame_colors(appearance('wr', classic, gold=True, artifact=True)), [0, 0, 0, 0, 0, 1, 0, 0, 0])
        self.assertEqual(frame_colors(appearance('wr', classic, gold=True, multicolorGradient='trim')),
                         [1, 0, 0, 1, 0, 1, 0, 0, 0])

    def test_classic_artifact_covers_its_colors(self):
        classic = 'magic/Classic/Main'
        self.assertEqual(frame_colors(appearance('g', classic, artifact=True)), [0, 0, 0, 0, 0, 0, 0, 0, 1])
        self.assertEqual(frame_colors(appearance('g', classic, artifact=True, artifactGradient='trim')),
                         [0, 0, 0, 0, 1, 0, 0, 0, 1])
        self.assertEqual(frame_colors(appearance('wu', classic, hybrid=True, artifact=True)),
                         [0, 0, 0, 0, 0, 0, 0, 0, 1])

    def test_classic_eldrazi_draws_a_hybrid_colorless(self):
        hybrid = appearance('wr', 'magic/Classic/Main', hybrid=True, colorlessStyle='eldrazi')
        self.assertEqual(frame_colors(hybrid), [0] * 9)
        self.assertEqual(frame_colors({**hybrid, 'colorKey': 'r', 'colors': 'r', 'hybrid': False}),
                         [0, 0, 0, 1, 0, 0, 0, 0, 0])

    def test_nyx_trim_covers_the_artifact_look(self):
        self.assertEqual(frame_colors(appearance('g', artifact=True, nyxStyle='star')), [0, 0, 0, 0, 1, 0, 0, 0, 0])
        self.assertEqual(frame_colors(appearance('g', artifact=True, nyxStyle='disabled')), [0, 0, 0, 0, 1, 0, 0, 0, 1])


if __name__ == '__main__':
    unittest.main()
