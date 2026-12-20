"""The visual model: five small CNNs, one per input (visual/extract.py).

- thumb: renderer, the layouts with rotated text (split, aftermath, room),
  Card Magician's clear frame (one yes/no output), the frame style (M15,
  Classic or M20) and Card Magician's frame colors (a yes/no output each,
  extract.py FRAME_COLORS)
- rarity: the set symbol's rarity
- indicator: the color indicator's colors, one yes/no output per color
- face: the face symbol (none, day, night, modal front, modal back)
- watermark: the watermark behind the text, or none

Each is a plain stack of 3x3 convolutions with max pooling, then average and
max pooling over the whole map, so the symbol may sit anywhere in its window.
"""
import torch
from torch import nn

from training.visual.extract import COLORS, FACES, FRAME_COLORS, FRAMES, LAYOUTS, RARITIES, RENDERERS, WATERMARKS

WIDTHS = (16, 32, 64, 96)


def outputs(task):
    """The number of outputs of a task's network."""
    return {'thumb': THUMB_SIZE, 'rarity': len(RARITIES), 'indicator': len(COLORS),
            'face': len(FACES), 'watermark': len(WATERMARKS)}[task]


class SmallNet(nn.Module):
    def __init__(self, outputs, widths=WIDTHS):
        super().__init__()
        layers, channels = [], 3
        for width in widths:
            layers += [nn.Conv2d(channels, width, 3, padding=1, bias=False), nn.BatchNorm2d(width), nn.ReLU(inplace=True),
                       nn.Conv2d(width, width, 3, padding=1, bias=False), nn.BatchNorm2d(width), nn.ReLU(inplace=True),
                       nn.MaxPool2d(2)]
            channels = width
        self.features = nn.Sequential(*layers)
        self.head = nn.Linear(2 * channels, outputs)

    def forward(self, images):
        """images: N x 3 x H x W, RGB in [0, 255], uint8 or float."""
        features = self.features(images.float() / 255 - 0.5)
        pooled = torch.cat([features.mean((2, 3)), features.amax((2, 3))], 1)
        return self.head(pooled)


# The thumb's layout count, whether it has a clear-frame output, frame
# styles and frame colors, by its number of outputs: vis-1 (4 layouts), vis-2
# (4 layouts and clear), vis-3 (with battles), vis-4 (with frame styles),
# then with frame colors.
THUMB_SIZE = len(RENDERERS) + len(LAYOUTS) + 1 + len(FRAMES) + len(FRAME_COLORS)
THUMB_OUTPUTS = {len(RENDERERS) + 4: (4, False, False, False), len(RENDERERS) + 5: (4, True, False, False),
                 len(RENDERERS) + len(LAYOUTS) + 1: (len(LAYOUTS), True, False, False),
                 len(RENDERERS) + len(LAYOUTS) + 1 + len(FRAMES): (len(LAYOUTS), True, True, False),
                 THUMB_SIZE: (len(LAYOUTS), True, True, True)}


def read_thumb(row):
    """The thumb network's renderer, layout and (if it has the outputs) clear
    frame, frame style and frame colors (a yes/no per FRAME_COLORS)."""
    layouts, clear, frames, colors = THUMB_OUTPUTS[len(row)]
    start = len(RENDERERS) + layouts
    result = {'renderer': RENDERERS[row[:len(RENDERERS)].argmax()],
              'layout': LAYOUTS[row[len(RENDERERS):start].argmax()]}
    if clear:
        result['clear'] = int(row[start] > 0)
    if frames:
        result['frame'] = FRAMES[row[start + 1:start + 1 + len(FRAMES)].argmax()]
    if colors:
        result['frameColor'] = (row[start + 1 + len(FRAMES):] > 0).int().tolist()
    return result


def load_nets(path, device='cpu'):
    """{task: SmallNet} from a model.pt, each sized by its saved head."""
    nets = {}
    for task, state in torch.load(path, map_location='cpu')['models'].items():
        net = SmallNet(state['head.weight'].shape[0])
        net.load_state_dict(state)
        nets[task] = net.to(device).eval()
    return nets
