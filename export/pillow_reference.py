"""Pillow's resampling, in plain numpy, for ports of the reading pipeline
(docs/inference.md) to copy: the pipeline cuts and scales images with
Pillow, and the models saw Pillow's pixels in training, so a port should
make the same pixels. These follow Pillow's C code (libImaging Resample.c
and Geometry.c) and match it exactly; running this file checks that against
the installed Pillow on card images and random ones.

    .venv/bin/python export/pillow_reference.py

- resize(): Image.resize with BICUBIC, BILINEAR or BOX. Two passes,
  horizontal then vertical, each rounding to 8 bits, with fixed-point
  weights (22 fractional bits). Used to scale a card to 750 px wide
  (bicubic), shrink it to the visual model's thumbnail and the watermark
  window (box), and fit an art visibility map to its box (bilinear).
- affine_bicubic(): Image.transform(AFFINE, BICUBIC), which cuts the
  reader's line crops. Pixels it samples outside the image are black.

Images are uint8 arrays, H x W x channels (or H x W).
"""
import math
import os
import sys

import numpy as np

PRECISION_BITS = 32 - 8 - 2


def bicubic(x):
    a = -0.5
    x = abs(x)
    if x < 1.0:
        return ((a + 2.0) * x - (a + 3.0)) * x * x + 1
    if x < 2.0:
        return (((x - 5) * x + 8) * x - 4) * a
    return 0.0


def bilinear(x):
    x = abs(x)
    return 1.0 - x if x < 1.0 else 0.0


def box(x):
    return 1.0 if -0.5 < x <= 0.5 else 0.0


FILTERS = {'bicubic': (bicubic, 2.0), 'bilinear': (bilinear, 1.0), 'box': (box, 0.5)}


def c_int(value):
    """C's (int) cast: toward zero."""
    return int(math.trunc(value))


def coefficients(in_size, out_size, kind):
    """Per output pixel: the first input pixel, and the fixed-point weights
    of the input pixels from it."""
    function, support = FILTERS[kind]
    scale = in_size / out_size
    filter_scale = max(scale, 1.0)
    support *= filter_scale
    result = []
    for out in range(out_size):
        center = (out + 0.5) * scale
        low = max(c_int(center - support + 0.5), 0)
        high = min(c_int(center + support + 0.5), in_size)
        weights = [function((x + low - center + 0.5) / filter_scale) for x in range(high - low)]
        total = sum(weights)
        if total != 0.0:
            weights = [w / total for w in weights]
        fixed = [c_int(w * (1 << PRECISION_BITS) + (0.5 if w >= 0 else -0.5)) for w in weights]
        result.append((low, np.array(fixed, np.int64)))
    return result


def resample_axis(pixels, out_size, kind, axis):
    """One pass over rows (axis 1) or columns (axis 0), rounded to uint8."""
    moved = np.moveaxis(pixels.astype(np.int64), axis, 0)
    out = np.empty((out_size, *moved.shape[1:]), np.int64)
    for index, (low, weights) in enumerate(coefficients(moved.shape[0], out_size, kind)):
        window = moved[low:low + len(weights)]
        total = (1 << (PRECISION_BITS - 1)) + np.tensordot(weights, window, axes=(0, 0))
        out[index] = np.clip(total >> PRECISION_BITS, 0, 255)
    return np.moveaxis(out, 0, axis).astype(np.uint8)


def resize(pixels, width, height, kind):
    """Image.resize((width, height), kind) of an H x W (x C) uint8 array."""
    if pixels.shape[1] == width and pixels.shape[0] == height:
        return pixels.copy()
    if pixels.shape[1] != width:
        # Pillow passes only the rows the vertical pass reads, which changes nothing.
        pixels = resample_axis(pixels, width, kind, 1)
    if pixels.shape[0] != height:
        pixels = resample_axis(pixels, height, kind, 0)
    return pixels


def cubic(v1, v2, v3, v4, d):
    """Geometry.c's BICUBIC: a cubic through four samples (a = -1)."""
    p1 = v2
    p2 = -v1 + v3
    p3 = 2 * (v1 - v2) + v3 - v4
    p4 = -v1 + v2 - v3 + v4
    return p1 + d * (p2 + d * (p3 + d * p4))


def affine_bicubic(pixels, width, height, data):
    """Image.transform((width, height), AFFINE, data, BICUBIC): output pixel
    (x, y) samples the input at (a (x+.5) + b (y+.5) + c, d (x+.5) + e (y+.5) + f)."""
    a, b, c, d, e, f = data
    source = pixels.astype(np.float64)
    if source.ndim == 2:
        source = source[..., None]
    in_height, in_width, channels = source.shape
    ys, xs = np.mgrid[0:height, 0:width].astype(np.float64)
    xs, ys = xs + 0.5, ys + 0.5
    x_in = a * xs + b * ys + c
    y_in = d * xs + e * ys + f
    inside = (x_in >= 0.0) & (x_in < in_width) & (y_in >= 0.0) & (y_in < in_height)
    x_in, y_in = x_in - 0.5, y_in - 0.5
    x0, y0 = np.floor(x_in), np.floor(y_in)
    dx, dy = x_in - x0, y_in - y0
    x0, y0 = x0.astype(np.int64) - 1, y0.astype(np.int64) - 1
    columns = [np.clip(x0 + k, 0, in_width - 1) for k in range(4)]

    def row(y):
        values = [source[y, column] for column in columns]
        return cubic(*values, dx[..., None])

    first = row(np.clip(y0, 0, in_height - 1))
    rows = [first]
    for k in (1, 2, 3):
        y = y0 + k
        valid = ((y >= 0) & (y < in_height))[..., None]
        rows.append(np.where(valid, row(np.clip(y, 0, in_height - 1)), rows[-1]))
    value = cubic(*rows, dy[..., None])
    out = np.where(value <= 0.0, 0, np.where(value >= 255.0, 255, np.trunc(np.clip(value, 0, 255))))
    out = np.where(inside[..., None], out, 0).astype(np.uint8)
    return out if pixels.ndim == 3 else out[..., 0]


def check():
    """Compares with the installed Pillow."""
    from PIL import Image
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.join(here, '..')
    sys.path.insert(0, os.path.join(root, 'recognizer'))
    import crops
    rng = np.random.default_rng(0)
    samples = [rng.integers(0, 256, (61, 47, 3), np.uint8)]
    folder = os.path.join(root, 'data/samples/import-test')
    paths = [os.path.join(folder, name) for name in sorted(os.listdir(folder))[:3]] if os.path.isdir(folder) else []
    native = os.path.join(root, 'data/datasets/mixed-v1/runs/cc-val-100-native/images')
    if os.path.isdir(native):  # Card Conjurer's own size, 2010 px wide
        paths.append(os.path.join(native, sorted(name for name in os.listdir(native) if name.endswith('.png'))[0]))
    for path in paths:
        with Image.open(path) as image:
            samples.append(np.asarray(image.convert('RGB')))
    art = os.path.join(root, 'data/onnx/v1-int8/art/0.png')
    if os.path.exists(art):  # a grayscale art visibility map
        samples.append(np.asarray(Image.open(art)))
    failures = checked = 0
    for pixels in samples:
        image = Image.fromarray(pixels)
        h, w = pixels.shape[:2]
        sizes = [(750, round(h * 750 / w), 'bicubic'), (96, 134, 'box'), (w // 4, h // 4, 'box'),
                 (w * 2, h * 2, 'bicubic'), (w - 3, h + 5, 'bilinear'), (w // 3, h // 2, 'bilinear')]
        for width, height, kind in sizes:
            want = np.asarray(image.resize((width, height), getattr(Image.Resampling, kind.upper())))
            got = resize(pixels, width, height, kind)
            if not np.array_equal(want, got):
                failures += 1
                print(f'resize {w}x{h} -> {width}x{height} {kind}: {np.abs(want.astype(int) - got).max()} off')
            checked += 1
        for _ in range(20 if pixels.ndim == 3 else 0):
            left, top = rng.uniform(-20, w * 0.7), rng.uniform(-10, h * 0.8)
            em = rng.uniform(4, 40)
            line = {'box': [left, top, left + rng.uniform(5, w * 0.5), top + 1.35 * em], 'fontSize': em,
                    'matrix': [1, 0, 0, 1, 0, 0]}
            if rng.random() < 0.3:
                line['fontSize'] = None
            want = crops.cut(image, line)
            l, t, r, btm = crops.crop_rectangle(line)
            width = crops.output_width(line)
            data = ((r - l) / width, 0, l, 0, (btm - t) / crops.HEIGHT, t)
            got = affine_bicubic(pixels, width, crops.HEIGHT, data)
            if not np.array_equal(want, got):
                failures += 1
                print(f'crop {line}: {np.abs(want.astype(int) - got).max()} off')
            checked += 1
    print(f'{checked} checked on {len(samples)} images:', 'all match Pillow' if not failures else f'{failures} mismatches')
    return failures


if __name__ == '__main__':
    sys.exit(1 if check() else 0)
