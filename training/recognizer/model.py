"""Line recognizers: a convolutional encoder down to one row of features per
`stride` pixels of width, a sequence layer, and per-frame token scores for
CTC decoding. A stride of 2 gives narrow repeated characters ("III", "//")
the frames CTC needs to separate them.

Three sequence layers (build(), by the config's "arch"):
- crnn: a two-layer bidirectional LSTM (crnn-1 to crnn-4). ONNX Runtime's
  WebGPU backend runs no LSTM, so it falls back to the CPU there.
- conv: four residual temporal convolutions (kernel 3, dilations 1, 2, 4, 8:
  each frame sees 15 frames, about 30 px, either side), after an encoder
  with half the channels in its first three blocks. Runs anywhere.
- attn: two transformer layers (width 256, 4 heads) over the whole line.
  Written out with plain operations, so its export keeps the line length
  dynamic. Runs anywhere. It takes each line's width too, and attends only
  to the line's own frames, so how lines are padded together in a batch
  changes nothing (its export has a second input, "widths").

Every model is called as model(images, widths), widths being each line's
width in pixels before padding; the crnn and conv models ignore them.
"""
import torch
from torch import nn
import torch.nn.functional as F


def block(channels_in, channels_out):
    return nn.Sequential(
        nn.Conv2d(channels_in, channels_out, 3, padding=1, bias=False),
        nn.BatchNorm2d(channels_out),
        nn.ReLU(inplace=True),
        nn.Conv2d(channels_out, channels_out, 3, padding=1, bias=False),
        nn.BatchNorm2d(channels_out),
        nn.ReLU(inplace=True),
    )


class CRNN(nn.Module):
    def __init__(self, classes, height=48, hidden=256, stride=4):
        super().__init__()
        if stride not in (2, 4):
            raise ValueError('stride must be 2 or 4')
        self.stride = stride
        self.encoder = nn.Sequential(
            block(3, 64), nn.MaxPool2d(2),                                    # H/2 x W/2
            block(64, 128), nn.MaxPool2d(2 if stride == 4 else (2, 1)),        # H/4 x W/stride
            block(128, 256), nn.MaxPool2d((2, 1)),                            # H/8
            block(256, 256), nn.MaxPool2d((2, 1)),                            # H/16
        )
        rows = height // 16
        self.collapse = nn.Sequential(
            nn.Conv2d(256, 512, (rows, 1), bias=False), nn.BatchNorm2d(512), nn.ReLU(inplace=True)
        )
        self.sequence = nn.LSTM(512, hidden, num_layers=2, bidirectional=True, batch_first=True, dropout=0.1)
        self.classify = nn.Linear(2 * hidden, classes)

    def forward(self, images, widths=None):
        features = self.collapse(self.encoder(images)).squeeze(2)    # B x 512 x T
        sequence, _ = self.sequence(features.transpose(1, 2))          # B x T x 2H
        return self.classify(sequence)                                 # B x T x classes

    def frames(self, widths):
        return torch.div(widths, self.stride, rounding_mode='floor')


class Encoder(nn.Module):
    """The CRNN's encoder and collapse: B x 3 x H x W -> B x 512 x W/2."""

    def __init__(self, height=48, widths=(64, 128, 256, 256)):
        super().__init__()
        a, b, c, d = widths
        self.encoder = nn.Sequential(
            block(3, a), nn.MaxPool2d(2),
            block(a, b), nn.MaxPool2d((2, 1)),
            block(b, c), nn.MaxPool2d((2, 1)),
            block(c, d), nn.MaxPool2d((2, 1)),
        )
        self.collapse = nn.Sequential(
            nn.Conv2d(d, 512, (height // 16, 1), bias=False), nn.BatchNorm2d(512), nn.ReLU(inplace=True)
        )

    def forward(self, images):
        return self.collapse(self.encoder(images)).squeeze(2)


class TemporalConv(nn.Module):
    def __init__(self, channels, dilation):
        super().__init__()
        self.conv = nn.Sequential(nn.Conv1d(channels, channels, 3, padding=dilation, dilation=dilation, bias=False),
                                  nn.BatchNorm1d(channels), nn.ReLU(inplace=True))

    def forward(self, x):
        return x + self.conv(x)


class ConvReader(nn.Module):
    stride = 2

    def __init__(self, classes, height=48):
        super().__init__()
        self.encoder = Encoder(height, (32, 64, 128, 256))
        self.sequence = nn.Sequential(*(TemporalConv(512, d) for d in (1, 2, 4, 8)))
        self.classify = nn.Conv1d(512, classes, 1)

    def forward(self, images, widths=None):
        return self.classify(self.sequence(self.encoder(images))).transpose(1, 2)    # B x T x classes

    def frames(self, widths):
        return torch.div(widths, self.stride, rounding_mode='floor')


class AttentionBlock(nn.Module):
    """A pre-norm transformer layer."""

    def __init__(self, width=256, heads=4):
        super().__init__()
        self.heads = heads
        self.norm1, self.norm2 = nn.LayerNorm(width), nn.LayerNorm(width)
        self.qkv, self.out = nn.Linear(width, 3 * width), nn.Linear(width, width)
        self.mlp = nn.Sequential(nn.Linear(width, 2 * width), nn.GELU(), nn.Linear(2 * width, width))

    def forward(self, x, mask=None):
        """x: B x T x width; mask: B x T, True on frames to attend to."""
        batch, width = x.shape[0], x.shape[2]
        q, k, v = self.qkv(self.norm1(x)).chunk(3, -1)
        q, k, v = (t.reshape(batch, -1, self.heads, width // self.heads).transpose(1, 2) for t in (q, k, v))
        # The fused kernel never holds the T x T scores, which for the widest
        # lines (960 frames) don't fit in GPU memory at batch 64.
        attend = mask[:, None, None, :] if mask is not None else None
        attended = F.scaled_dot_product_attention(q, k, v, attn_mask=attend)
        x = x + self.out(attended.transpose(1, 2).reshape(batch, -1, width))
        return x + self.mlp(self.norm2(x))


class AttentionReader(nn.Module):
    stride = 2

    def __init__(self, classes, height=48):
        super().__init__()
        self.encoder = Encoder(height)
        self.project = nn.Linear(512, 256)
        self.sequence = nn.ModuleList([AttentionBlock(), AttentionBlock()])
        self.classify = nn.Linear(256, classes)

    def forward(self, images, widths=None):
        x = self.project(self.encoder(images).transpose(1, 2))
        mask = None
        if widths is not None:  # each line's own frames
            mask = torch.arange(x.shape[1], device=x.device)[None, :] < self.frames(widths.to(x.device))[:, None]
        for layer in self.sequence:
            x = layer(x, mask)
        return self.classify(x)    # B x T x classes

    def frames(self, widths):
        return torch.div(widths, self.stride, rounding_mode='floor')


ARCHS = ('crnn', 'conv', 'attn')


def build(config, classes=None):
    """The recognizer a training config describes ("arch", default crnn)."""
    arch = config.get('arch', 'crnn')
    classes = classes or len(config['tokens'])
    if arch == 'crnn':
        return CRNN(classes, height=config['height'], stride=config['stride'])
    if config['stride'] != 2:
        raise ValueError(f'{arch} has a stride of 2')
    return {'conv': ConvReader, 'attn': AttentionReader}[arch](classes, height=config['height'])


def greedy_decode(logits, frames):
    """Best path: most likely token per frame, repeats merged, blanks dropped."""
    best = logits.argmax(-1).cpu()
    decoded = []
    for row, length in zip(best, frames.tolist()):
        ids = []
        previous = 0
        for token in row[:length].tolist():
            if token != previous and token != 0:
                ids.append(token)
            previous = token
        decoded.append(ids)
    return decoded
