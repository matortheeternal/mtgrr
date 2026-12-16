"""A CRNN line recognizer: a convolutional encoder down to one row of features
per `stride` pixels of width, a bidirectional LSTM, and per-frame token scores
for CTC decoding. A stride of 2 gives narrow repeated characters ("III",
"//") the frames CTC needs to separate them."""
import torch
from torch import nn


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

    def forward(self, images):
        features = self.collapse(self.encoder(images)).squeeze(2)    # B x 512 x T
        sequence, _ = self.sequence(features.transpose(1, 2))          # B x T x 2H
        return self.classify(sequence)                                 # B x T x classes

    def frames(self, widths):
        return torch.div(widths, self.stride, rounding_mode='floor')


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
