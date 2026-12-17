"""Saves Card Conjurer's rendered cards as PNGs, resized as they are rendered
so full-size images (2010x2814) never pile up on disk. Reads requests from
stdin, each a line

    <png to write>\t<width>\t<height>\t<width to save at, 0 for as is>

followed by the card's pixels, width * height * 4 bytes of RGBA rows. For each
it writes the image (resized bicubic, as the detector's inputs are) and answers
"ok <scale>" or "error <message>".
"""
import sys

from PIL import Image

requests = sys.stdin.buffer
while header := requests.readline():
    target, width, height, target_width = header.decode().rstrip('\n').split('\t')
    width, height, target_width = int(width), int(height), int(target_width)
    pixels = requests.read(width * height * 4)
    try:
        if len(pixels) != width * height * 4:
            raise ValueError(f'{len(pixels)} bytes of pixels for {width}x{height}')
        image = Image.frombuffer('RGBA', (width, height), pixels, 'raw', 'RGBA', 0, 1)
        scale = 1.0
        if target_width and target_width != width:
            scale = target_width / width
            image = image.resize((target_width, round(height * scale)), Image.Resampling.BICUBIC)
        image.save(target)
        print(f'ok {scale!r}', flush=True)
    except Exception as error:  # reported to the caller, which fails the card
        print(f'error {error!r}'.replace('\n', ' '), flush=True)
