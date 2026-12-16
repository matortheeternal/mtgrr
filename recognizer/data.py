"""Line crops and their transcriptions, as cut by crops.py."""
import json
import os
import random
import re

import numpy as np
import torch
from torch.utils.data import Dataset, Sampler

SYMBOL = re.compile(r'\{[^{}]+\}')
BLANK = '<blank>'
UNKNOWN = '<unk>'


def tokenize(text):
    """Characters, with each {symbol} as one token."""
    tokens = []
    position = 0
    for match in SYMBOL.finditer(text):
        tokens.extend(text[position:match.start()])
        tokens.append(match.group())
        position = match.end()
    tokens.extend(text[position:])
    return tokens


class Vocabulary:
    def __init__(self, tokens):
        self.tokens = [BLANK, UNKNOWN, *tokens]
        self.index = {token: position for position, token in enumerate(self.tokens)}

    @classmethod
    def from_lines(cls, lines):
        return cls(sorted({token for line in lines for token in tokenize(line['text'])}))

    def encode(self, text):
        unknown = self.index[UNKNOWN]
        return [self.index.get(token, unknown) for token in tokenize(text)]

    def decode(self, ids):
        return ''.join(self.tokens[i] for i in ids)


def read_lines(directory):
    with open(os.path.join(directory, 'lines.jsonl')) as file:
        return [json.loads(line) for line in file if line.strip()]


class LineCrops(Dataset):
    def __init__(self, directory, vocabulary, lines=None):
        self.directory = directory
        with open(os.path.join(directory, 'meta.json')) as file:
            self.height = json.load(file)['height']
        self.lines = lines if lines is not None else read_lines(directory)
        self.vocabulary = vocabulary
        self.targets = [vocabulary.encode(line['text']) for line in self.lines]
        self.crops = None

    def __len__(self):
        return len(self.lines)

    def __getitem__(self, index):
        if self.crops is None:  # opened per worker process
            self.crops = np.memmap(os.path.join(self.directory, 'crops.u8'), dtype=np.uint8, mode='r')
        line = self.lines[index]
        size = self.height * line['width'] * 3
        crop = np.array(self.crops[line['offset']:line['offset'] + size]).reshape(self.height, line['width'], 3)
        image = torch.from_numpy(crop).permute(2, 0, 1).float().div_(255).sub_(0.5)
        return image, torch.tensor(self.targets[index], dtype=torch.long), index


def collate(batch):
    images, targets, indices = zip(*batch)
    height = images[0].shape[1]
    width = max(image.shape[2] for image in images)
    padded = torch.zeros(len(images), 3, height, width)
    for position, image in enumerate(images):
        padded[position, :, :, :image.shape[2]] = image
    widths = torch.tensor([image.shape[2] for image in images], dtype=torch.long)
    lengths = torch.tensor([len(target) for target in targets], dtype=torch.long)
    return padded, widths, torch.cat(targets), lengths, torch.tensor(indices)


class WidthBatches(Sampler):
    """Batches of lines of similar width (less padding), in random order."""

    def __init__(self, widths, batch_size, shuffle, seed=0):
        self.widths = widths
        self.batch_size = batch_size
        self.shuffle = shuffle
        self.random = random.Random(seed)

    def batches(self):
        order = list(range(len(self.widths)))
        if self.shuffle:
            # Jitter so batches differ between epochs.
            keys = [width * (1 + 0.1 * self.random.random()) for width in self.widths]
        else:
            keys = self.widths
        order.sort(key=lambda index: keys[index])
        batches = [order[start:start + self.batch_size] for start in range(0, len(order), self.batch_size)]
        if self.shuffle:
            self.random.shuffle(batches)
        return batches

    def __iter__(self):
        return iter(self.batches())

    def __len__(self):
        return (len(self.widths) + self.batch_size - 1) // self.batch_size
