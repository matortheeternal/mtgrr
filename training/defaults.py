"""The repository's folders, and the models the reading pipeline runs unless told otherwise."""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'data')

MODELS = {
    'detector': os.path.join(DATA, 'detector/det-5/best.pt'),
    'masks': os.path.join(DATA, 'detector/det-5/masks.npz'),
    'recognizer': os.path.join(DATA, 'recognizer/conv-6/best.pt'),
    'visual': os.path.join(DATA, 'visual/vis-5'),
    'art_visibility': os.path.join(DATA, 'layout/art-visibility.npz'),
}
