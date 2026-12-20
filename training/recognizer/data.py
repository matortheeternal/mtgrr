"""Line crops and their transcriptions, as cut by crops.py."""
import io
import json
import os
import random
import re

import numpy as np
import torch
from PIL import Image
from torch.utils.data import Dataset, Sampler

from training.recognizer.crops import LINE_BOTTOM, LINE_TOP, PAD_SYMBOL, PAD_X, cut

# Framed crops are cut for training with frames that vary as a detector's
# would: the baseline (or a symbol line's band) moved by up to SHIFT em, the
# size off by up to SCALE, and PAD_LEFT and PAD_RIGHT em of space beside the
# text instead of the usual padding, short of any neighbouring line (crops.room).
SHIFT = 0.1
SCALE = 0.08
PAD_LEFT = (0.1, 0.5)
PAD_RIGHT = (0.1, 0.6)
PAD_SYMBOL_SIDES = (0.05, 0.4)


def pad(rng, sides, usual, free):
    """A random padding from `sides`, short of a neighbour `free` em away
    (unless even the usual padding reaches it)."""
    return min(rng.uniform(*sides), max(free - 0.05, usual))


def jittered(line, rng):
    """The line's box and font size as a randomly framed detection would give them."""
    left, top, right, bottom = line['box']
    free_left, free_right = line['room']
    shift, scale = rng.uniform(-SHIFT, SHIFT), rng.uniform(1 - SCALE, 1 + SCALE)
    size = line['fontSize']
    if size:
        baseline = bottom - LINE_BOTTOM * size + shift * size
        left_pad, right_pad = pad(rng, PAD_LEFT, PAD_X, free_left), pad(rng, PAD_RIGHT, PAD_X, free_right)
        size *= scale
        box = [left - (left_pad - PAD_X) * size, baseline - LINE_TOP * size,
               right + (right_pad - PAD_X) * size, baseline + LINE_BOTTOM * size]
        return box, size
    height = bottom - top
    left_pad = pad(rng, PAD_SYMBOL_SIDES, PAD_SYMBOL, free_left)
    right_pad = pad(rng, PAD_SYMBOL_SIDES, PAD_SYMBOL, free_right)
    middle = (top + bottom) / 2 + shift * height
    height *= scale
    return [left - (left_pad - PAD_SYMBOL) * height, middle - height / 2,
            right + (right_pad - PAD_SYMBOL) * height, middle + height / 2], None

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
    """Crops of a split. Framed crops (crops.py --framed) are cut with the
    labelled frame, or with jitter a random one."""

    def __init__(self, directory, vocabulary, lines=None, jitter=False):
        self.directory = directory
        with open(os.path.join(directory, 'meta.json')) as file:
            meta = json.load(file)
        self.height = meta['height']
        self.framed = meta.get('framed', False)
        self.png = meta.get('png', False)
        if jitter and not self.framed:
            raise ValueError(f'{directory} has no framed crops to jitter')
        self.jitter = jitter
        self.lines = lines if lines is not None else read_lines(directory)
        self.vocabulary = vocabulary
        self.targets = [vocabulary.encode(line['text']) for line in self.lines]
        self.crops = None

    def __len__(self):
        return len(self.lines)

    def __getitem__(self, index):
        if self.crops is None:  # opened per worker process
            name = 'crops.png.bin' if self.png else 'crops.u8'
            self.crops = np.memmap(os.path.join(self.directory, name), dtype=np.uint8, mode='r')
        line = self.lines[index]
        if self.png:
            data = self.crops[line['offset']:line['offset'] + line['bytes']].tobytes()
            with Image.open(io.BytesIO(data)) as decoded:
                pixels = np.asarray(decoded.convert('RGB'))
        if self.framed:
            height, width = line['cropHeight'], line['cropWidth']
            if not self.png:
                pixels = np.array(self.crops[line['offset']:line['offset'] + height * width * 3]).reshape(height, width, 3)
            # DataLoader seeds `random` in each worker.
            box, size = jittered(line, random) if self.jitter else (line['box'], line['fontSize'])
            crop = cut(Image.fromarray(pixels), {'box': box, 'matrix': line['toCrop'], 'fontSize': size})
        elif self.png:
            crop = pixels
        else:
            size = self.height * line['width'] * 3
            crop = np.array(self.crops[line['offset']:line['offset'] + size]).reshape(self.height, line['width'], 3)
        image = torch.from_numpy(np.array(crop)).permute(2, 0, 1).float().div_(255).sub_(0.5)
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
        # The random state each epoch's order was drawn from, by epoch
        # (counting from 0), for resuming. With persistent workers, DataLoader
        # draws the next epoch's order as soon as an epoch ends.
        self.epoch = 0
        self.states = {}

    def state(self, epoch):
        """The random state the order of `epoch` (counting from 0) is drawn from."""
        return self.random.getstate() if epoch == self.epoch else self.states[epoch]

    def restore(self, epoch, state):
        """Draws the next order as the order of `epoch` from `state`."""
        self.epoch = epoch
        self.states = {}
        self.random.setstate(state)

    def batches(self):
        self.states = {epoch: state for epoch, state in self.states.items() if epoch >= self.epoch - 1}
        self.states[self.epoch] = self.random.getstate()
        self.epoch += 1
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
