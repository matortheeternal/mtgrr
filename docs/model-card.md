# MTGRR models, v3.2

MTGRR (Magic: The Gathering Reverse Rendering) reads an image of a card made
with a card editor and gives back the card's data: name, mana cost, type
line, rules text, flavor text, power and toughness, loyalty, defense,
rarity, color indicator, watermark, artist, frame color, layout and
template. These
are the trained models it runs, exported to ONNX.

- Version: v3.2, exported 20 December 2026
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

The int8 models (11.5 MB, 10.3 MB gzipped) store their weights as int8 and
compute in float32; any ONNX Runtime CPU or GPU backend runs them. A float32
copy (45 MB) gives the same output on 520 of 525 reference cards; the
differences are hard cases that both get partly wrong, so the int8 models
are the ones to use. The JavaScript package gives the same output as Python
on all 525, on the CPU and with WebGPU.

The models run in a pipeline: scale the card, detect lines, read the visual
networks, apply the layout rules, turn sideways text upright, mask, crop and
read the lines, then assemble the fields. `docs/inference.md` describes
every step for ports, `python -m training.pipeline.read --onnx <folder>` runs them in
Python, and the npm package `mtgrr` (`inference/js/`) runs them in JavaScript.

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
Card Magician cards come from 67 sets that don't appear in training. These
are cards with a real error in a primary field. Flavor text and watermarks
aren't counted, and neither are characters the reader has no token for.

| | Cards with an error |
|---|---|
| Card Magician, against the answer keys | 48 of 4,854 (0.99 per 100) |
| MSE and Card Conjurer, against the labelled lines | 59 of 3,748 (1.57 per 100) |
| Rotated and sideways text (split, room and battle cards, meld halves) | 3 of 213 (1.41 per 100) |

The first two rows were checked by hand for v3 (vis-4). On those cards v3.1
gives the same fields but for five Card Magician cards: three Classic
commons it now reads as common rather than uncommon, and two it gets wrong
(a Classic card read as M15, a token read as a normal card).

The third row is new in v3.1. A meld half is scored only on what it shows:
the top half on its name, cost, layout and template, the bottom half on the
rest. Its three errors are a misread rules line and a stray " /4" on two
meld bottom halves, and an MSE split card's name read "H.RT" for "H.R.T".

v3.2, on the same validation cards and not checked by hand: 69 of 4,950
Card Magician cards have an error outside the watermark (103 with v3.1),
52 of them outside the artist too. The layout rules now know Card
Magician's M20 Emblem, Mechanic, MechanicEmblem and Archetypes templates
and the Spotlight map, which v3.1 got wrong on 20 of 23 validation cards;
3 Archetypes cards are still wrong, on their rules text's line breaks.
MSE has 97 of 2,006 cards with an error outside the artist, Card Conjurer
16 of 1,859.

The artist is wrong on 45 of the 8,815 validation cards (0.51 per 100): 18
from Card Magician, 25 from MSE and 2 from Card Conjurer, mostly spacing
and letters misread in long credits.

The frame color differs from what the frame draws on 158 of 4,919 Card
Magician validation cards (vis-6; vis-5 on the same labels: 290). The
labels follow Card Magician's frame code: Classic gold and the full
artifact gradient cover the colors, Classic's Eldrazi style draws
colorless, M15 nyx trim covers the artifact look, and the clear frame
shows no color. Most errors are a missed artifact, land or second gold
color, and M15 two-color gold and hybrid frames.

Speed, per card, on an RTX 4070 SUPER and its CPU, image decoding included:

| Runtime | Upright cards | Rotated and sideways cards |
|---|---|---|
| Python with PyTorch on CUDA, batches of 8 (v3) | 67 ms | |
| JavaScript (the `mtgrr` package) with ONNX Runtime and WebGPU | 149 ms | 243 ms |
| JavaScript with ONNX Runtime on the CPU | 791 ms | 1,184 ms |

Rotated and sideways cards take longer because the detector runs again on
each turned view.

### Final test

The held-out test set was read once, on 20 December 2026, with v3.1 as
released (before v3.2's layout rules, which answer its first two notes
below): 7,005 renders (mixed-v3r test), whose Card Magician cards come from
sets in neither training nor validation. These counts weren't checked by
hand, so they include what the validation rows above leave out. Flavor text,
watermarks and the artist aren't counted.

| | Cards with an error |
|---|---|
| Card Magician | 111 of 5,072 (2.19 per 100) |
| Card Magician, without templates the pipeline has no family for and one set's transforming battles | 44 of 5,005 (0.88 per 100) |
| Card Conjurer | 8 of 940 (0.85 per 100) |
| MSE | 81 of 993 (8.16 per 100) |

- 27 Card Magician errors are templates with no family in the layout rules
  (M20 mechanic, emblem and archetype cards, Spotlight maps). Validation
  has 23 such cards.
- 40 are the 20 transforming battles of one set. The fronts are read as
  single-faced battles, and the backs have their back-triangle symbol read
  but stay normal cards. Validation has no transforming battles.
- Of the other 44, 37 are reading or assembly errors.
- MSE does worse than on validation: 8.16 per 100, against 4.94 unchecked.
  Most are rules text (43) and names (20).

Python with PyTorch on CUDA read the test set at 65 ms per card.

## Limitations

- **Meld halves** have no art box, and give only the fields their half
  shows.
- **Frame color** is given for Card Magician renders only, and not for
  split, aftermath and room cards or clear frames. An app that turns it into a color
  override may draw a color indicator the card didn't have.
- **Watermarks** drawn in Card Magician's current flat tints are often
  missed (187 of 940 in validation); the training renders predate them.
- **English only.** The first release reads English designs. Accented
  letters are known to the reader but were rare in training, so names like
  "Chūnibyō" are sometimes misread; text with a letter outside ASCII is
  counted but not scored.
- **Classic frames:** the decorative name font causes most remaining reading
  errors, and because Classic footers print no rarity letter, a white common
  set symbol can be read as uncommon.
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
366146634a362d8e33f208723553ef2f9549ad020c9a9c26339aab3a46012841  visual-face.onnx
7aaa55f732db290bd41f2820a1fa2be7f781265afbd7f255f6c9e819a711caf8  visual-indicator.onnx
a821e1c5de989d1efeb2cf55dea4b2fb5e83dac52858c5e22633ecba328c80fc  visual-rarity.onnx
ec4ce121117745ec09778a0bab6453b1f3f1718db0ba1d81ba2fadd87142c6fa  visual-thumb.onnx
1e1bd54b3cad02715dafeff82e217c2e6b6cfefe8d2265c7165bee29e95de415  visual-watermark.onnx
d19f5550cd0e4302319d6ddc9cceea33e8bfc3e3a0894797ee55574861d84b44  config.json
58dfa04e507138560aac710ad0c0cc0c0aaf764f56d25a4f26a8f76e3876883c  masks.json
731febd1d515ac7aec9e04641be6a9627b96732adc7260274cf3c1ff4ebd38ac  art.json
```
