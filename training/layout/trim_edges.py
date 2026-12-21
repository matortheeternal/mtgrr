"""Leaves out the art's outermost pixels next to the frame (or the box's edge):
frames are anti-aliased, and a render scaled or compressed after drawing
smears a pixel or two of frame onto the art.
inference/js/src/magic/trimEdges.js does the same."""
import numpy as np

STEPS = ((0, -1), (0, 1), (-1, 0), (1, 0))


def _neighbor(array, dy, dx):
    """array[y + dy, x + dx] at each [y, x], False past the edge."""
    height, width = array.shape
    out = np.zeros_like(array)
    out[max(0, -dy):height - max(0, dy), max(0, -dx):width - max(0, dx)] = \
        array[max(0, dy):height + min(0, dy), max(0, dx):width + min(0, dx)]
    return out


def trim_edges(rgba, margin):
    """rgba: an (h, w, 4) uint8 array, alpha 255 where the art shows; changed in place."""
    shown = rgba[..., 3] == 255
    for _ in range(margin):
        shown = np.logical_and.reduce([shown] + [_neighbor(shown, dy, dx) for dy, dx in STEPS])
    rgba[~shown] = 0
    return rgba
