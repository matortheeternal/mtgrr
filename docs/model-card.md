# MTGRR models, v3.2.1

MTGRR (Magic: The Gathering Reverse Rendering) reads an image of a card made
with a card editor and gives back the card's data: name, mana cost, type
line, rules text, flavor text, power and toughness, loyalty, defense,
rarity, color indicator, watermark, artist, frame color, layout and
template. These
are the trained models it runs, exported to ONNX.

- Version: v3.2.1, 21 December 2026: v3.2's models (exported 20 December
  2026) with the art masks measured again, leaving out the double-faced card
  symbol's shadow
- Models: det-5 (detector), conv-6 (reader), vis-6 (visual)
- License: MIT, the same as the code (see below)

## Files

| File | What it does | Size (int8) |
|---|---|---|
| `detector.onnx` | Finds each line of text on the card and its region (name, cost, type, rules, flavor, P/T, loyalty, saga chapter, footer and others; 18 regions) | 5.46 MB |
| `reader.onnx` | Reads one line of text from its crop (convolutional, CTC, 312 tokens: letters including accented ones, digits, punctuation and mana symbols) | 4.92 MB |
| `visual-thumb.onnx` | From a thumbnail of the whole card: the renderer (Card Magician, MSE, Card Conjurer), the layout (normal, split, aftermath, room, battle), the clear frame, the frame style (M15, Classic, M20) and the frame's colors (each of W, U, B, R, G, gold, hybrid, land, artifact) | 0.23 MB |
| `visual-rarity.onnx` | The set symbol's rarity (common, uncommon, rare, mythic, special) | 0.23 MB |
| `visual-indicator.onnx` | The color indicator (W, U, B, R, G) | 0.23 MB |
| `visual-face.onnx` | The double-faced card symbol (day, night, modal front and back, battle, back triangle) | 0.22 MB |
| `visual-watermark.onnx` | The watermark (90 classes: mana, guild, clan, college and other watermarks) | 0.24 MB |
| `config.json` | Everything the code around the models needs: regions, tokens, labels, windows, sizes | |
| `masks.json` | Where each template puts text, so text in the art is ignored | |
| `art.json`, `art/*.png` | Where the art shows through each Card Magician frame, to cut the art out (not needed by the JavaScript package) | |
| `LICENSE`, `MODEL_CARD.md` | The license, and this model card | |

The int8 models (11.5 MB, 10.3 MB gzipped) store their weights as int8 and
compute in float32; any ONNX Runtime CPU or GPU backend runs them. A float32
copy (45 MB) is exported too; the int8 models are the ones to use.

The models run in a pipeline: scale the card, detect lines, read the visual
networks, apply the layout rules, turn sideways text upright, mask, crop and
read the lines, then assemble the fields. In the MTGRR repository,
`docs/inference.md` describes every step for ports,
`python -m training.pipeline.read --onnx <folder>` runs them in Python, and
the npm package `mtgrr` (`inference/js/`) runs them in JavaScript.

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

## Limitations

- **Meld halves** have no art box, and give only the fields their half
  shows.
- **Frame color** is given for Card Magician renders only, and not for
  split, aftermath and room cards or clear frames. An app that turns it into
  a color override may draw a color indicator the card didn't have.
- **Watermarks** drawn in Card Magician's current flat tints are often
  missed; the training renders predate them.
- **English only.** The models are meant for English designs. Accented
  letters are known to the reader but were rare in training, so they are
  sometimes misread.
- **Classic frames:** the decorative name font is harder to read, and
  because Classic footers print no rarity letter, a white common set symbol
  can be read as uncommon.
- **Templates:** only the templates of the three renderers are known. Text
  where no known template puts text is dropped.
- **Not read:** the collector number and other footer text are detected
  but not returned as fields.

## License

The models are released under the MIT License, the same as MTGRR's code; see
`LICENSE`.

Magic: The Gathering is a trademark of Wizards of the Coast LLC. MTGRR is
unofficial and is not affiliated with or endorsed by Wizards of the Coast.

## Checksums (SHA-256, int8)

```
16ef1616692c18e7790ba1396fbf8fd65bfd2813d917c5e1a8ef96764045f176  detector.onnx
70c98b79bec364779bbb34f8bbf82ccf62d8daff3a95eec3c2091d5441bc4f51  reader.onnx
758b457a8da8d447ea0954f909e71ee3565b655b9e5a5ddb779b933c04091491  visual-face.onnx
ee5ce017fd8e5f1aa1e8878126d8560f38f2621adeca82f20373eb2a226824c6  visual-indicator.onnx
cecbce5afd602b626d8bbf844a880a467917bd8004bbddcefd4d51b37a3db7a6  visual-rarity.onnx
61a9fc4315c79366d4b15d26061054f61d7aa9971f0f19284b810d81ae7dac69  visual-thumb.onnx
bd72ba8079add032e275f4a4ac65b8fa96a8aad8e167dc07416382bd93f299df  visual-watermark.onnx
d19f5550cd0e4302319d6ddc9cceea33e8bfc3e3a0894797ee55574861d84b44  config.json
58dfa04e507138560aac710ad0c0cc0c0aaf764f56d25a4f26a8f76e3876883c  masks.json
731febd1d515ac7aec9e04641be6a9627b96732adc7260274cf3c1ff4ebd38ac  art.json
```
