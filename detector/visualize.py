"""Draws what the detector and recognizer make of card images: each detected
line's crop box and baseline, coloured by region, with the text read from it.

    .venv/bin/python detector/visualize.py --detector data/detector/det-1/best.pt \
        --recognizer data/recognizer/crnn-2/best.pt --out data/detector/det-1/show <image>...

With --masks and --dataset, lines outside where the image's labelled template
puts text are dropped (masks.py).
"""
import argparse
import os

import torch
from PIL import Image, ImageDraw, ImageFont

from data import load_image
from detect import crop_line, detect
from evaluate import Reader, recognizer_crops
import masks as text_masks
from model import load

COLORS = {'name': '#d81b60', 'cost': '#8e24aa', 'type': '#3949ab', 'rules': '#00897b', 'flavor': '#f4511e',
          'pre': '#6d4c41', 'pt': '#c0ca33', 'loyalty': '#fb8c00'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--detector', required=True)
    parser.add_argument('--recognizer', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--masks')
    parser.add_argument('--dataset', help='where the images are, to look up their templates for --masks')
    parser.add_argument('images', nargs='+')
    args = parser.parse_args()
    device = torch.device('cuda')
    detector = load(args.detector, device)
    masks = text_masks.load(args.masks) if args.masks else None
    templates = {}
    if masks is not None:
        for split in ('train', 'val', 'test'):
            templates |= text_masks.templates(args.dataset, split)
    reader = Reader(args.recognizer, device)
    font = ImageFont.load_default(size=15)
    os.makedirs(args.out, exist_ok=True)
    for path in args.images:
        tensor, size = load_image(path)
        lines = detect(detector, tensor[None].to(device).contiguous(memory_format=torch.channels_last), [size])[0]
        if masks is not None:
            lines = text_masks.keep(lines, masks.get(templates[os.path.relpath(path, args.dataset)]))
        with Image.open(path) as image:
            image = image.convert('RGB')
        texts = reader.read([recognizer_crops.cut(image, crop_line(line)) for line in lines])
        panel = Image.new('RGB', (image.width * 2, image.height), 'white')
        panel.paste(image, (0, 0))
        draw = ImageDraw.Draw(panel)
        for line, text in zip(lines, texts):
            color = COLORS[line['region']]
            left, top, right, bottom = crop_line(line)['box']
            draw.rectangle([left, top, right, bottom], outline=color, width=1)
            draw.line([line['left'], line['baseline'], line['right'], line['baseline']], fill=color, width=1)
            draw.text((image.width + 8, line['baseline'] - 12), f'{line["region"]}: {text}', fill=color, font=font)
        panel.save(os.path.join(args.out, os.path.splitext(os.path.basename(path))[0] + '.png'))
        print(path, len(lines), 'lines')


if __name__ == '__main__':
    main()
