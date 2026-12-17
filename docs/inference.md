# Running the exported models (for ports of the reading pipeline)

How `pipeline/read.py` turns a card image into card JSON when it runs the
exported ONNX models, written for a port to another language (JavaScript
first). The port runs trained models only; training stays in Python.

The Python code is the specification. This page says where everything is,
which order the steps run in, and where a port can quietly go wrong. When
it and the code disagree, the code wins. Please report the difference.

## 1. Files

Everything is under the MTGRR checkout (`~/git/mtgrr`). `data/` is not in
git.

| What | Where |
| --- | --- |
| Models, int8 weights (12.4 MB): use these | `data/onnx/v1-int8/` |
| Same models, float32 (49 MB) | `data/onnx/v1/` |
| Step-by-step fixtures, 21 images | `data/onnx/v1-int8/fixtures/` |
| Reference output, 320 images | `data/onnx/v1-int8/reference/` |

An export folder holds:

- `detector.onnx`, `reader.onnx`, `visual-thumb.onnx`, `visual-rarity.onnx`,
  `visual-indicator.onnx`, `visual-face.onnx`. A later export adds
  `visual-watermark.onnx`.
- `config.json`: everything the code around the models needs: the
  detector's regions, the reader's 207 tokens, the visual labels, windows,
  margin, thumbnail size and output counts. Read the values from it rather
  than copying them into the code.
- `masks.json`: where each template puts text (step 7).
- `art.json` and `art/<n>.png`: where the art shows through each frame
  (step 6).
- `export.json`: sizes, and how far each export's output is from PyTorch's.

The int8 files store weights as int8 with `DequantizeLinear` nodes, so
computation is float32 and any ONNX Runtime opset-17 CPU backend runs them.
The models were exported by `export/to_onnx.py`. A new export changes only
the files, not this contract; section 9 lists what the next one adds.

Python files to port, in pipeline order:

| Step | File |
| --- | --- |
| Orchestration | `pipeline/read.py` (`Pipeline.read`, `Pipeline.assemble`) |
| Scaling, tensor | `detector/data.py` (`scaled_card`, `card_tensor`, `rescale`, `core_rows`) |
| Lines from maps | `detector/detect.py` (`lines_from_maps`, `components`, `crop_line`) |
| Text masks | `detector/masks.py` (`core_cells`, `keep`) |
| Visual inputs | `visual/extract.py` (`anchors`, `cut`, `card_inputs`, `WINDOWS`, `MARGIN`) |
| Visual readings | `visual/predict.py` (`VisualModel.inputs`, `.predict`), `visual/nets.py` (`read_thumb`) |
| Layout facts | `layout/rules.py` (`facts`, `card_facts`) |
| Art | `layout/art.py` (all of it) |
| Line crops | `recognizer/crops.py` (`crop_rectangle`, `cut`) |
| Reader | `detector/evaluate.py` (`Reader.read`), `recognizer/model.py` (`greedy_decode`) |
| Fields | `assembly/assemble.py` (all of it) |
| Pillow's resampling | `export/pillow_reference.py` |

Unit tests worth porting with them: `assembly/test_assemble.py`,
`layout/test_rules.py` and `layout/test_art.py`.

## 2. Recommended shape (the user may decide otherwise)

- **Separate the core from the runtime.** Keep a pure-JS core: pixels in,
  card JSON out, with no Card Magician imports. Give it the ONNX Runtime
  module (`onnxruntime-node` and `onnxruntime-web` share the
  `InferenceSession` / `Tensor` API) and an image decoder. The same code
  then runs in Node tests, the Electron main process and a browser worker.
- **Start in Electron with `onnxruntime-node`.** Run it where the Python
  process is spawned now (`electron/runMtgrr.js`). It's the closest to
  Python's speed: about 1.2 s per card on this machine's CPU (detector
  0.45 s, reader 0.55 s). The web build can follow with `onnxruntime-web`
  (WASM) in a worker, which will be slower.
- **Model folder.** Until models ship with the app, read them from
  `<MTGRR folder>/data/onnx/v1-int8`, using the existing MTGRR folder
  setting.
- **Same output.** The output is the same JSON records `pipeline/read.py`
  writes (section 5), so the existing `mapMtgrrRecords.js` keeps working.
- **One card at a time.** Read cards one at a time (Python with
  `--batch 1`), which is what the fixtures and reference use (step 9).

## 3. Pixels: match Pillow

The models were trained on pixels Pillow made, and small differences in
crops change text reads. Match Pillow exactly.

- **Decoding.** Pillow's `convert('RGB')` does three things:
  - It ignores embedded color profiles. Card Magician's JPEGs carry one.
  - It drops alpha without blending. Card Conjurer's PNGs have transparent
    corners whose stored RGB is black.
  - It ignores EXIF rotation.

  A browser canvas does all three by default. In Chromium use
  `createImageBitmap(blob, {colorSpaceConversion: 'none', premultiplyAlpha:
  'none', imageOrientation: 'none'})` (or the current equivalent), or use a
  plain decoder:
  - `pngjs` for PNG is exact.
  - JPEG decoders differ by a level or two from Pillow's libjpeg-turbo
    (islow IDCT, fancy upsampling). Measure against the fixtures' sources.
- **Resampling.** `export/pillow_reference.py` reimplements, in about 100
  lines of numpy, Pillow's `resize` (bicubic, bilinear and box) and
  `transform(AFFINE, BICUBIC)`. Its self-check matches Pillow bit for bit
  on 136 cases. Port it, not the browser's `drawImage`. Points to keep:
  - Two passes, horizontal then vertical, each rounded to uint8.
  - Fixed-point weights with 22 fractional bits; C's truncating `(int)`.
  - The affine cut samples at pixel centers (+0.5), uses a = -1 cubic
    weights, truncates rather than rounds, and is black outside the image.
- **Crops and fills.**
  - `Image.crop` outside the image gives black.
  - `paste((128, 128, 128), box)` fills a rectangle, clipped to the image.
- **Python's `round()` rounds halves to even** (`round(2.5) == 2`). Use a
  helper wherever the Python rounds: window boxes, crop widths, art boxes.

## 4. The steps (`Pipeline.read` for one image)

Coordinates: "750 px" means the card scaled to 750 px wide. The detector,
visual windows, layout rules, masks and art boxes all work there. "File
px" is the image as given: line crops and art cuts are taken from it.

### 1. Scale

- `scale = 750 / width`.
- If the width isn't 750, resize to `(750, round(height * scale))` with
  bicubic.
- Card Magician exports at 750×1046, so `scale` is 1. MSE exports at 375 px
  by default (upscaled here); Card Conjurer at 2010 px.

### 2. Detector

- **Input** `images`, float32, N×3×H×W:
  - RGB of the scaled card, `pixel / 255 - 0.5`.
  - Zero-padded at the bottom and right, so H and W are multiples of 32
    (750 → 768, 1046 → 1056). Padding is 0 after the shift, which is mid
    grey.
- **Output** `maps`, N×(3+10)×H/2×W/2:
  - channel 0: core logit;
  - channel 1: the baseline's offset in em;
  - channel 2: log of the font size in em;
  - channels 3–12: region logits, in `config.detector.regions` order.
- Use only the unpadded part: `h // 2` rows and `w // 2` columns of the
  scaled card.
- **Lines** (`lines_from_maps`):
  1. Core = `sigmoid(core) > 0.5`.
  2. Find blobs with `components`: runs per row; a run joins a run in the
     row above when their columns overlap (no diagonals); union-find.
     Blobs under 6 pixels are dropped.
  3. Per blob:
     - `em = exp(median(size))`
     - `baseline = median((row + 0.5) * 2 + offset * em)`, per pixel, with
       that `em`
     - `left = min(col) * 2`, `right = (max(col) + 1) * 2`
     - `region` = argmax of the sum over the blob of `softmax(regions)`
     - `symbols` = region is `cost` or `chapter`
     - `pixels` = the blob's size
  4. Medians follow numpy: the mean of the middle two for an even count.
  5. Sort lines by `(baseline, left)`.

  The fixtures' `steps.json` `found` is this list.

### 3. Visual model (`card_inputs`, `VisualModel`)

- **Anchors.** `type` is the smallest baseline among type lines; `name` the
  smallest among name lines (750 px).
- **Windows** (`config.visual.windows`), cut from the scaled card only when
  their anchor exists:
  - Box: `(x0, round(anchor + y0), x1, round(anchor + y1))`, black outside
    the card.
  - A window with `scale` (the watermark window) is box-resized to
    `size // scale`.
  - `config.visual.windows` already lists the watermark window. Cut and run
    only the windows of networks the export has (`config.visual.outputs`).
  - Then remove the margin (`config.visual.margin`: 12 px left and right,
    8 px top and bottom, in the stored pixels).
- **Model input sizes** (H×W):

  | Input | Size |
  | --- | --- |
  | rarity | 88×156 |
  | indicator | 72×88 |
  | face | 92×108 |
  | watermark (next export) | 76×152 |
  | thumb | 134×96 |

- **Thumb.**
  1. Copy the scaled card.
  2. If there is a type anchor, paint (128, 128, 128) over
     `(582, round(type - 56), 738, round(type + 28))`, which hides the
     rarity symbol.
  3. Box-resize the whole card to 96×134. This ignores its aspect ratio.
- **Inputs** are uint8, N×3×H×W, RGB. The network normalizes them itself.
- **Readings from logits:**
  - thumb: `renderers` = argmax of the first 3; `layouts` = argmax of the
    next 4. If there are 8 outputs (next export), `clear = logit[7] > 0`.
  - rarity: argmax.
  - indicator: one yes/no per WUBRG, `logit > 0`.
  - face: argmax.
  - watermark (next export): argmax over `config.visual.watermarks`.
  - A network whose window is missing gives nothing for that card.

### 4. Layout facts

`card_facts(facts(found), seen)` from `layout/rules.py`. It's short; port
it line for line. It gives `renderer`, `layout`, `template`,
`sourceTemplate` (the renderer's own template, which keys the masks and
the assembly), `faceSymbol`, `rarity`, `colorIndicator` and `watermark`.

### 5. Rotated cards and non-cards

- **Rotated.** If the layout is `split`, `aftermath` or `room`, the text is
  rotated and isn't read: no lines go on.
- **Not a card.** Otherwise, with no `name` or `type` line, the card is
  `{"error": "not a card: no name or type line found"}`, for example a card
  back or a blank image.

### 6. Art (`layout/art.py`)

- **Boxes.** `art_boxes(card, found, clear)` gives `(slot, [left, top,
  width, height])` at 750 px.
  - Card Magician tokens, walkers, main and adventure cards move the box's
    bottom to the type line when it is within range.
  - The output box is `round(value / scale)` per value, in file px.
- **Cut** (when the app wants the art):
  1. Find the visibility map with `visibility_for(maps, sourceTemplate,
     slot_index, box750)`: same template and slot, the nearest box by
     summed absolute difference. `art.json` lists the maps; each PNG is the
     size of its box at 750 px.
  2. Bilinear-resize the map to the file-px box.
  3. Keep the pixels where it is ≥ 250 (`art.json` `shown`); the rest is
     transparent, or black if the user picks that.
  4. The cut is the whole box, so Card Magician's stretch-to-fill puts it
     back in place.
- **No map** (MSE and Card Conjurer for now): the cut is the plain crop.

### 7. Text masks (`detector/masks.py`)

- Only for the card's `sourceTemplate`; a template without a mask keeps all
  its lines.
- `masks.json` gives each template as 131 strings of 94 `0`/`1` cells
  (8 px cells over 750×1046).
- A line's cells, using `core_rows`:
  - text lines: core = `baseline - 0.45 em` to `baseline - 0.05 em`;
  - symbol lines: `baseline - 0.75 em` to `baseline - 0.25 em`.

  Its cells are rows `max(floor(top / 8), 0)` to `floor(bottom / 8) + 1`
  and columns `max(floor(left / 8), 0)` to `floor(right / 8) + 1`. Ends are
  exclusive, and beyond the mask is cut off, as numpy slicing does.
- Keep the line when that slice isn't empty and its mean is ≥ 0.5.

### 8. Line crops (`crop_line`, `recognizer/crops.py`)

1. Scale the kept lines to file px: `baseline`, `left`, `right` and `em`
   each divided by `scale`.
2. Box:
   - Text lines: `[left, baseline - 1.0 em, right, baseline + 0.35 em]`,
     padded by `0.25 em` left and right.
   - Symbol lines: `[left, baseline - em, right, baseline]`, padded by
     `0.15 × height` on all sides.
3. Output: 48 px high; width `clamp(round(48 × w / h), 1, 1920)`.
4. Cut it from the file-px image with `affine_bicubic`, data
   `(w / width, 0, left, 0, h / 48, top)`.

### 9. Reader

- **Input** `lines`.
- **Batching.** Take all of the card's crops, sort them by width (stable),
  and split them into chunks of 256. In each chunk, put every crop at the
  left of a zero tensor as wide as the widest crop: float32 N×3×48×W,
  `pixel / 255 - 0.5`, zero beyond each crop.
- **Batching changes the result.** The LSTM is bidirectional and reads the
  padding, so a crop's text can depend on its batch mates. Batch exactly
  this way to match the reference. Python batches across all cards of a
  `--batch`; the reference used `--batch 1`.
- **Output** `logits`: N×(W/2)×207.
- **Decode** (greedy CTC):
  1. For crop i, take the first `floor(width_i / 2)` frames.
  2. Per frame, argmax.
  3. Merge repeats, then drop blanks (token 0).
  4. Join `config.reader.tokens`, then strip `' '` (spaces only) from both
     ends.

### 10. Fields (`assembly/assemble.py`)

Port it line for line, with its 23 tests. It takes the kept lines (file
px, with `text`) and the `sourceTemplate`.

Watch for Python behavior in it:

- **`min`/`max` with `key`:** return the first of equal values. Ties
  happen; keep that order.
- **`sorted`:** stable, with tuple keys.
- **`max(dict, key=dict.get)`:** the first key in insertion order.
- **`re.match`:** anchors at the start only; `re.sub` replaces all.
- **Character classes:** `\s` and `\b` are Unicode-aware in Python. JS
  `\b` is ASCII-only, which affects the apostrophe mend after accented
  letters. Use explicit classes where it matters.
- **Stripping:** `str.strip()` strips all whitespace; `strip(' ')` only
  spaces.
- **Empty values:** an empty string is falsy and `'' or None` is `None`.
  Fields are `null`, never `""`.
- **Identity:** `is` / `is not` compare objects, so use `===` on the same
  objects.

## 5. Output (one JSON object per image)

Keys in this order, as `Pipeline.assemble` builds them:

- **A read card:**
  ```
  {"image", "renderer", "layout", "template", "faceSymbol", "art": [{"slot", "box"}],
   "fields": {"name", "manaCost", "typeLine", "rulesText", "preText", "postText",
              "flavorText", "power", "toughness", "loyalty", "colorIndicator",
              "rarity", "watermark"}, "parts"?: {"adventure": {...fields}}}
  ```
- **A rotated card:** the same, with every field `null` and
  `"unread": "rotated text"`.
- **Not a card, or an unreadable file:** `{"image", "error"}`.

## 6. Testing

- **Fixtures** (`data/onnx/v1-int8/fixtures/`, made by `export/fixtures.py`).
  - `index.json` lists 21 images:
    - Card Magician: main, saga, saga creature, class, walker, adventure,
      leveler, token, transform and modal faces, and split and room cards
      (rotated, not read);
    - MSE: main and walker, one at 375 px;
    - Card Conjurer: 750 px and 2010 px;
    - a blank image (not a card).
  - Each folder holds:
    - `source.*`: the image;
    - `card.png`: the scaled card;
    - `visual-<network>.png`: the exact model inputs;
    - `crops/<i>.png`: the exact line crops;
    - `art-<i>.png`: the cuts;
    - `steps.json`: every step's result, down to `result`, the output
      record.
  - Test each step on its own:
    - pixels exactly (`card.png`, inputs, crops) for PNG sources;
    - lines and logits within about 1e-3;
    - facts, kept lines and text exactly.
- **Reference** (`data/onnx/v1-int8/reference/`).
  - `images.txt` lists 320 images (absolute paths):
    - 200 Card Magician;
    - 70 MSE (some rendered at 375 px and upscaled);
    - 50 Card Conjurer, 10 of them at 2010 px.
  - `expected.jsonl` is `pipeline/read.py --onnx data/onnx/v1-int8 --batch 1`
    on them. Rerunning it gives identical output (20 of 20 checked), at
    about 1.0 s per card.
  - Compare a port's output with
    `.venv/bin/python export/compare.py data/onnx/v1-int8/reference/expected.jsonl <port.jsonl>`,
    which counts identical cards and lists every difference.
- **Acceptance:**
  - every fixture's `result` is identical;
  - on the reference, at least 317 of 320 cards are identical, and you have
    looked at every difference. Two things can cause one: a JPEG decoder a
    level off from Pillow's, or ONNX Runtime builds differing in the last
    float bits, which can flip a near-tied argmax.
  - Report the time per card.

## 7. Speed and size

- Targets: under 1 s per card; about 10 MB to download (int8 models,
  12.4 MB raw, about 11 MB gzipped).
- Run the reader on all of a card's lines in one batch, as above. Don't
  run it per line: that's slower, and it changes results.
- Reuse the sessions across cards; creating one takes a while.

## 8. Not covered yet

The port should handle these the way the Python does today:

- Rotated text: split, aftermath and room cards aren't read.
- Card footers: rarity on basics, the artist.
- MSE and Card Conjurer art maps: plain crops for now.

## 9. The next export (vis-2)

Code that follows `config.json` needs no change. The next export adds:

- `visual-watermark.onnx`, with `watermark: 90` in `config.visual.outputs`;
- the thumb's 8th output (`thumb: 8`), the clear frame, used by
  `art_boxes(..., clear=...)` to place the art.

The output gains `fields.watermark` (Card Magician's watermark id, such as
`"ravnica/wu"`, or `null`).
