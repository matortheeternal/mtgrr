# MTGRR models, v3

MTGRR (Magic: The Gathering Reverse Rendering) reads an image of a card made
with a card editor and gives back the card's data: name, mana cost, type
line, rules text, flavor text, power and toughness, loyalty, rarity, color
indicator, watermark, layout and template. These are the trained models it
runs, exported to ONNX.

- Version: v3, exported 19 December 2026
- Models: det-5 (detector), conv-6 (reader), vis-4 (visual)
- License: MIT, the same as the code (see below)

## Files

| File | What it does | Size (int8) |
|---|---|---|
| `detector.onnx` | Finds each line of text on the card and its region (name, cost, type, rules, flavor, P/T, loyalty, saga chapter, footer and others; 18 regions) | 5.46 MB |
| `reader.onnx` | Reads one line of text from its crop (convolutional, CTC, 312 tokens: letters including accented ones, digits, punctuation and mana symbols) | 4.92 MB |
| `visual-thumb.onnx` | From a thumbnail of the whole card: the renderer (Card Magician, MSE, Card Conjurer), the layout (normal, split, aftermath, room, battle), the clear frame, and the frame style (M15, Classic, M20) | 0.22 MB |
| `visual-rarity.onnx` | The set symbol's rarity (common, uncommon, rare, mythic, special) | 0.23 MB |
| `visual-indicator.onnx` | The color indicator (W, U, B, R, G) | 0.23 MB |
| `visual-face.onnx` | The double-faced card symbol (day, night, modal front and back, battle, back triangle) | 0.22 MB |
| `visual-watermark.onnx` | The watermark (90 classes: mana, guild, clan, college and other watermarks) | 0.24 MB |
| `config.json` | Everything the code around the models needs: regions, tokens, labels, windows, sizes | |
| `masks.json` | Where each template puts text, so text in the art is ignored | |
| `art.json`, `art/*.png` | Where the art shows through each Card Magician frame, to cut the art out | |

The int8 models (11.5 MB, 10.3 MB gzipped) store their weights as int8 and
compute in float32; any ONNX Runtime CPU or GPU backend runs them. A float32
copy (45 MB) gives the same output on 317 of 320 reference cards; the
differences are hard cases that both get partly wrong, so the int8 models
are the ones to use.

The models run in a pipeline: scale the card, detect lines, read the visual
networks, apply the layout rules, mask, crop and read the lines, then
assemble the fields. `docs/inference.md` describes every step for ports, and
`pipeline/read.py --onnx <folder>` runs them in Python.

## Intended use

Turning images of cards made with Card Magician, Magic Set Editor (MSE) or
Card Conjurer back into editable card data, for example to import cards
whose project files are lost.

The models were trained only on images rendered by those three tools, never
on scans or photographs of printed cards. They may work on scans or photos,
but results will vary.

## Training data

All training images are synthetic renders, made for this project:

| Renderer | Training images |
|---|---|
| Card Magician | 47,323 |
| Magic Set Editor | 16,554 |
| Card Conjurer | 15,007 |
| Total | 78,884 |

- **Card text:** fan-made custom sets published on EggHub.
- **Art:** official card art, fetched from Scryfall, placed in the art box of
  the rendered cards.
- **Frames, set symbols and watermarks:** as each renderer draws them.
- **The reader** trained on 1,087,007 line crops cut from these renders.

No images, card text or other training data are included with the models.

## Accuracy

Measured on a held-out validation set of 8,815 renders (mixed-v3r val). Its
Card Magician cards come from 67 sets that don't appear in training. These are cards with a real error in a primary
field. Flavor text and watermarks aren't counted, and neither are characters
the reader has no token for.

| | Cards with an error |
|---|---|
| Card Magician, against the answer keys | 48 of 4,854 (0.99 per 100) |
| MSE and Card Conjurer, against the labelled lines | 59 of 3,748 (1.57 per 100) |

The 213 validation cards with rotated text (split, aftermath and room cards,
and battles) aren't in these numbers; see Limitations.

Speed, per card, on an RTX 4070 SUPER and its CPU:

| Runtime | Time per card |
|---|---|
| Python with PyTorch on CUDA, batches of 8 | 67 ms |
| JavaScript with ONNX Runtime and WebGPU (Card Magician) | 144 ms |
| JavaScript with ONNX Runtime on the CPU (Card Magician) | 756 ms |
| Python with ONNX Runtime on the CPU | 792 ms |

## Limitations

- **Rotated text isn't read.** Split, aftermath and room cards, and battles
  exported portrait, give their layout, template and art but no text.
- **Watermarks** drawn in Card Magician's current flat tints are often
  missed (187 of 940 in validation); the training renders predate them.
- **Accented letters** are known to the reader but were rare in training, so
  names like "Chūnibyō" are sometimes misread.
- **Classic frames:** the decorative name font causes most remaining reading
  errors, and because Classic footers print no rarity letter, a white common
  set symbol is sometimes read as uncommon.
- **Templates:** only the templates of the three renderers are known. Text
  where no known template puts text is dropped.
- **Not read:** the artist, collector number and other footer text are
  detected but not returned as fields.

## License

The models are released under the MIT License, the same as MTGRR's code; see
`LICENSE`.

Magic: The Gathering is a trademark of Wizards of the Coast LLC. MTGRR is
unofficial and is not affiliated with or endorsed by Wizards of the Coast.

## Checksums (SHA-256, int8)

```
16ef1616692c18e7790ba1396fbf8fd65bfd2813d917c5e1a8ef96764045f176  detector.onnx
70c98b79bec364779bbb34f8bbf82ccf62d8daff3a95eec3c2091d5441bc4f51  reader.onnx
33130c4cc3c488626390347cd9ea957c2fe360846275e13fb8b19ca27293ec68  visual-face.onnx
54280bb53987afc3f1c75ce8e0afce71e7c60eabc51fb41c124815179cc1d016  visual-indicator.onnx
acba9b3c1850d667d81ac1a25f25d3b020b22846a36f88c06f65daf0be8a7d7c  visual-rarity.onnx
0385b030ba0ea5cfc4fdbb9ea943415f63fb7598fefca12c69776831c194ec27  visual-thumb.onnx
22dd3eb0361aa48f16eb27ee742dfa9dd79bfddaa438eff1a61e7722f13ee1a2  visual-watermark.onnx
be019c809042e28fec638dcc4d6032a40d74e85528f700431e00f3325b9e16f3  config.json
946a709649c67ae7795d537d2c5701b245a4f4a9b16325e31def16bc6aa58aa8  masks.json
731febd1d515ac7aec9e04641be6a9627b96732adc7260274cf3c1ff4ebd38ac  art.json
```
