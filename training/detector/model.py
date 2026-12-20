"""The line detector: a small U-Net over the whole card, with per-pixel line
core, baseline offset, font size and region outputs at half resolution."""
import torch
from torch import nn
from torch.nn import functional as F

from training.detector.data import REGIONS


def conv(channels_in, channels_out, stride=1):
    return nn.Sequential(
        nn.Conv2d(channels_in, channels_out, 3, stride=stride, padding=1, bias=False),
        nn.BatchNorm2d(channels_out),
        nn.ReLU(inplace=True),
    )


class Residual(nn.Module):
    def __init__(self, channels_in, channels_out, stride=1):
        super().__init__()
        self.body = nn.Sequential(
            conv(channels_in, channels_out, stride),
            nn.Conv2d(channels_out, channels_out, 3, padding=1, bias=False),
            nn.BatchNorm2d(channels_out),
        )
        self.skip = (nn.Identity() if stride == 1 and channels_in == channels_out else nn.Sequential(
            nn.Conv2d(channels_in, channels_out, 1, stride=stride, bias=False), nn.BatchNorm2d(channels_out)))

    def forward(self, x):
        return F.relu(self.body(x) + self.skip(x), inplace=True)


def stage(channels_in, channels_out):
    return nn.Sequential(Residual(channels_in, channels_out, 2), Residual(channels_out, channels_out))


class Up(nn.Module):
    def __init__(self, channels_in, channels_skip, channels_out):
        super().__init__()
        self.merge = nn.Sequential(conv(channels_in + channels_skip, channels_out), conv(channels_out, channels_out))

    def forward(self, x, skip):
        x = F.interpolate(x, size=skip.shape[2:], mode='bilinear', align_corners=False)
        return self.merge(torch.cat([x, skip], 1))


class Detector(nn.Module):
    """Outputs: core logit, baseline offset (em), log font size, and a logit
    for each of `regions` (names)."""

    def __init__(self, width=32, regions=REGIONS):
        super().__init__()
        self.regions = list(regions)
        w = width
        self.stem = nn.Sequential(conv(3, w, 2), conv(w, w))            # 1/2
        self.down1 = stage(w, 2 * w)                                    # 1/4
        self.down2 = stage(2 * w, 4 * w)                                # 1/8
        self.down3 = stage(4 * w, 6 * w)                                # 1/16
        self.down4 = stage(6 * w, 8 * w)                                # 1/32
        self.up3 = Up(8 * w, 6 * w, 4 * w)
        self.up2 = Up(4 * w, 4 * w, 3 * w)
        self.up1 = Up(3 * w, 2 * w, 2 * w)
        self.up0 = Up(2 * w, w, 2 * w)
        self.head = nn.Sequential(conv(2 * w, 2 * w), nn.Conv2d(2 * w, 3 + len(self.regions), 1))

    def forward(self, images):
        s0 = self.stem(images)
        s1 = self.down1(s0)
        s2 = self.down2(s1)
        s3 = self.down3(s2)
        s4 = self.down4(s3)
        x = self.up3(s4, s3)
        x = self.up2(x, s2)
        x = self.up1(x, s1)
        x = self.up0(x, s0)
        return self.head(x)    # B x (3 + regions) x H/2 x W/2


def split_outputs(outputs):
    return outputs[:, 0], outputs[:, 1], outputs[:, 2], outputs[:, 3:]


# det-1 was trained before planeswalker loyalty costs had a region of their own.
DET1_REGIONS = REGIONS[:8]


def load(path, device):
    """A trained detector, ready for inference."""
    checkpoint = torch.load(path, map_location='cpu', weights_only=False)
    config = checkpoint['config']
    model = Detector(config['width'], config.get('regions', DET1_REGIONS))
    model.load_state_dict(checkpoint['model'])
    return model.to(device, memory_format=torch.channels_last).eval()
