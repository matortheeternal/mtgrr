"""The visual model: four small CNNs, one per input (visual/extract.py).

- thumb: renderer, and the layouts with rotated text (split, aftermath, room)
- rarity: the set symbol's rarity
- indicator: the color indicator's colors, one yes/no output per color
- face: the face symbol (none, day, night, modal front, modal back)

Each is a plain stack of 3x3 convolutions with max pooling, then average and
max pooling over the whole map, so the symbol may sit anywhere in its window.
"""
import torch
from torch import nn

from extract import COLORS, FACES, LAYOUTS, RARITIES, RENDERERS

WIDTHS = (16, 32, 64, 96)


def outputs(task):
    """The number of outputs of a task's network."""
    return {'thumb': len(RENDERERS) + len(LAYOUTS), 'rarity': len(RARITIES), 'indicator': len(COLORS),
            'face': len(FACES)}[task]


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
        """images: N x 3 x H x W, uint8 RGB."""
        features = self.features(images.float() / 255 - 0.5)
        pooled = torch.cat([features.mean((2, 3)), features.amax((2, 3))], 1)
        return self.head(pooled)
