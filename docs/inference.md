# Running the exported models (for ports of the reading pipeline)

How `training/pipeline/read.py` turns a card image into card JSON when it runs the
exported ONNX models, written for a port to another language (JavaScript
first). The port runs trained models only; training stays in Python.

The Python code is the specification. This page says where everything is,
which order the steps run in, and where a port can quietly go wrong. When
it and the code disagree, the code wins. Please report the difference.

## 1. Files

Everything is under the MTGRR checkout (`~/git/mtgrr`). `dist/` and `data/`
are not in git.

| What | Where |
| --- | --- |
| Models, int8 weights (11.5 MB): use these | `dist/models/mtgrr-v3.2.1-int8/` |
| Same models, float32 (45 MB) | `dist/models/mtgrr-v3.2/` |
| Step-by-step fixtures, 35 images | `data/port-tests/v3.2-int8/fixtures/` |
| Reference output, 525 images | `data/port-tests/v3.2-int8/reference/` |
| The JavaScript port (the npm package `mtgrr`) | `inference/js/` |

The v3.2 export is det-5, conv-6 and vis-6; v3.2.1 is the same models with
new art masks (section 12). v3.1 (`data/onnx/v3.1*`, with
vis-5), v3 (`data/onnx/v3*`, with vis-4) and v1 (`data/onnx/v1*`, with a
BiLSTM reader) are superseded.

An export folder holds:

- `detector.onnx`, `reader.onnx`, `visual-thumb.onnx`, `visual-rarity.onnx`,
  `visual-indicator.onnx`, `visual-face.onnx`, `visual-watermark.onnx`.
- `config.json`: everything the code around the models needs: the
  detector's regions, the reader's 312 tokens, the visual labels, windows,
  margin, thumbnail size and output counts. Read the values from it rather
  than copying them into the code.
- `masks.json`: where each template puts text (step 7).
- `art.json` and `art/<n>.png`: where the art shows through each frame
  (step 6).
- `export.json`: sizes, and how far each export's output is from PyTorch's.
- `LICENSE` and `MODEL_CARD.md`, for the release archive.

The int8 files store weights as int8 with `DequantizeLinear` nodes, so
computation is float32 and any ONNX Runtime opset-17 CPU backend runs them.
The models were exported by `training/export/to_onnx.py`. A new export changes only
the files, not this contract; sections 9 to 12 list what v3, v3.1, v3.2 and v3.2.1 changed.

Python files to port, in pipeline order:

| Step | File |
| --- | --- |
| Orchestration | `training/pipeline/read.py` (`Pipeline.read`, `Pipeline.assemble`) |
| Scaling, tensor | `training/detector/data.py` (`scaled_card`, `card_tensor`, `rescale`, `core_rows`) |
| Lines from maps | `training/detector/detect.py` (`lines_from_maps`, `components`, `crop_line`) |
| Text masks | `training/detector/masks.py` (`core_cells`, `keep`) |
| Visual inputs | `training/visual/extract.py` (`anchors`, `cut`, `card_inputs`, `WINDOWS`, `MARGIN`) |
| Visual readings | `training/visual/predict.py` (`VisualModel.inputs`, `.predict`), `training/visual/nets.py` (`read_thumb`) |
| Layout facts | `training/layout/rules.py` (`facts`, `card_facts`, `framed_template`) |
| Art | `training/layout/art.py` (all of it) |
| Line crops | `training/recognizer/crops.py` (`crop_rectangle`, `cut`) |
| Reader | `training/detector/evaluate.py` (`Reader.read`), `training/recognizer/model.py` (`greedy_decode`) |
| Fields and rarity | `training/assembly/assemble.py` (all of it) |
| Pillow's resampling | `training/export/pillow_reference.py` |

Unit tests worth porting with them: `training/assembly/test_assemble.py`,
`training/layout/test_rules.py` and `training/layout/test_art.py`.

## 2. The JavaScript port

`inference/js/` is the port, published as the npm package `mtgrr` (`inference/js/README.md`).
It keeps the core apart from the runtime: it is given the ONNX Runtime
module (`onnxruntime-node` and `onnxruntime-web` share the
`InferenceSession` / `Tensor` API) and an image decoder, so the same code
runs in Node tests, Electron's main process and a browser worker.

- `inference/js/src/engine/`: the models and the pixels (steps 1 to 3, 7 to 9).
- `inference/js/src/magic/`: the rules, views and assembly (steps 4 to 6, 10).
- `inference/js/src/models.js` and `zip.js`: downloading the models' release archive from GitHub and unpacking it
  (`inference/js/models.json` holds their checksums), or using a folder.
  `modelCache.js` lists and removes the cached model folders.
- `inference/js/src/magic/cutArt.js`, `engine/artMaps.js` and `png.js`: the art cut
  (`read(image, { art: true })`), the same as `training/layout/art.py`'s `cut`.
- `inference/js/scripts/manifest.js`: writes `inference/js/models.json` from a release
  archive and its tag.
- `inference/js/scripts/parity.js`: compares the port with the fixtures
  (`--fixtures`) or the reference (`--images`, `--expected`), and times it.

It reads cards one at a time, as the fixtures and reference do (Python with
`--batch 1`; step 9). Card Magician runs it in Electron's main process. On
this machine it takes 149 ms per upright card with WebGPU (RTX 4070 SUPER)
and 0.79 s on the CPU; rotated and sideways cards take 243 ms and 1.18 s.

To release new models:

1. Zip the export folder with its files at the top level of the archive, and upload it
   to a new GitHub release whose tag is `models-<major>.<minor>.<patch>`. Never replace
   the archive of an earlier tag: older packages check its checksum.
2. Run `npm run manifest -- --archive <zip> --tag models-<version>` in `inference/js/`.
   It writes the archive's URL and checksum and each model file's checksum to
   `models.json`; the tag names the cache folder.
3. Run the parity checks on the new models, then publish a new package version.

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
- **Resampling.** `training/export/pillow_reference.py` reimplements, in about 100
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

Coordinates: "750 px" means the card scaled to 750 px across its short
side (its width, but for a landscape export). The detector,
visual windows, layout rules, masks and art boxes all work there. "File
px" is the image as given: line crops and art cuts are taken from it.

### 1. Scale

- `scale = 750 / min(width, height)`: the short side, which is the width
  except for landscape exports (MSE's split cards and battles).
- If the short side isn't 750, resize to `(round(width * scale),
  round(height * scale))` with bicubic.
- Card Magician exports at 750×1046, so `scale` is 1. MSE exports at 375 px
  by default (upscaled here); Card Conjurer at 2010 px.

### 2. Detector

- **Input** `images`, float32, N×3×H×W:
  - RGB of the scaled card, `pixel / 255 - 0.5`.
  - Zero-padded at the bottom and right, so H and W are multiples of 32
    (750 → 768, 1046 → 1056). Padding is 0 after the shift, which is mid
    grey.
- **Output** `maps`, N×(3+18)×H/2×W/2:
  - channel 0: core logit;
  - channel 1: the baseline's offset in em;
  - channel 2: log of the font size in em;
  - channels 3–20: region logits, in `config.detector.regions` order.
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
  smallest among name lines (750 px). With no type line but a name, `type`
  is `name + 534` (`NAME_TO_TYPE`): a blank type line's bar sits there.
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
  | watermark | 76×152 |
  | thumb | 134×96 |

- **Thumb.**
  1. Copy the scaled card.
  2. If there is a type anchor, paint (128, 128, 128) over
     `(582, round(type - 56), 738, round(type + 28))`, which hides the
     rarity symbol.
  3. Box-resize the whole card to 96×134. This ignores its aspect ratio.
- **Inputs** are float32, N×3×H×W, RGB in [0, 255]. The network normalizes
  them itself. (Models before v3.2 take uint8; feed the type the session's
  input declares.)
- **Readings from logits:**
  - thumb (21 outputs): `renderer` = argmax of the first 3; `layout` =
    argmax of the next 5; `clear = logit[8] > 0`; `frame` = argmax of the
    next 3 over `config.visual.frames` (M15, Classic, M20); `frameColor` =
    one yes/no per `config.visual.frameColors` (W, U, B, R, G, gold,
    hybrid, land, artifact), `logit > 0`, for the last 9.
  - rarity: argmax, and `rarityConfidence` = the softmax's largest value,
    rounded to 4 places.
  - indicator: one yes/no per WUBRG, `logit > 0`.
  - face: argmax.
  - watermark: argmax over `config.visual.watermarks`.
  - A network whose window is missing gives nothing for that card.

### 4. Layout facts

`card_facts(facts(found), seen)` from `training/layout/rules.py`. Port it line for
line. It gives `renderer`, `layout`, `template`, `frame`, `sourceTemplate`
(the renderer's own template, which keys the masks and the assembly),
`faceSymbol`, `rarity`, `rarityConfidence`, `colorIndicator`, `watermark`
and `frameColor`. `frameColor` is the frame's colors as a Card Magician
color override (`frame_color`: the colors, then `h` for a hybrid pair, `m`
for gold, `l` land, `a` artifact, or `c`), given for Card Magician cards
whose layout isn't split, aftermath or room and whose frame isn't clear.

Card Magician's M20 helper templates and the Spotlight map look like
other families to the line rules, so `card_magician_family` decides them
first, from the first name line's baseline: a card with a face symbol and
a centred name above `MAP_NAME_BASELINE` is a map; on the M20 frame, a
typed card is an emblem when its type line starts with "Emblem", and an
untyped one is Archetypes, Mechanic or MechanicEmblem by its name's
baseline.

A battle read turned (step 5) whose name starts right of
`BATTLE_FACE_NAME_LEFT` shows the transforming-battle symbol: its
`faceSymbol` is `battle`, and its output `layout` is `transform`
(`FACE_LAYOUTS`), as is a back triangle's.

The facts run twice. The first pass, on the found lines without text,
picks the mask and decides whether the card is read. Some rules need the
text (a land's type line, a leveler's "Level up"), so after reading, the
facts run again on the read lines (750 px, with `text`), and that card is
the one used for art and output. A card with no read lines keeps the first.

### 5. Views: rotated and sideways text, and non-cards

Text that isn't upright is read in a view of the image turned upright: `k`
counterclockwise quarter turns, done exactly as Pillow's `transpose` does
(`inference/js/src/engine/transpose.js`). Each card gets `textTurns` (the views its
text is read in) and `views` (every view whose lines are read), by
`text_views`:

- **Rotated layouts exported portrait** (Card Magician): `TEXT_TURNS` gives
  `split`, `room` and `battle` text at `k = 3`, and `aftermath` at 0 (its
  top half) and 1 (its bottom half). `views` adds view 0, whose lines are
  masked as usual.
- **Rotated layouts exported landscape** (MSE's split cards and battles):
  the text is upright (`textTurns` is `(0,)`), and the footer runs up the
  card, so view 1 (`FOOTER_TURN`) is read too, keeping only its `rarity`,
  `number` and `illustrator` lines.
- **Sideways cards** (either half of a meld card's back): when the layout
  isn't rotated and view 0 has no `name` or `type` line, the detector runs
  on each `SIDEWAYS` turn (`k = 1`) of the scaled card. The view with the
  most card text (`name`, `type`, `rules` and `flavor` lines) wins if it
  has any. Its lines become the card's lines, the facts run on them, and
  `meldStyle` is `top` when it has a name line, else `bottom`. The window
  networks (rarity, indicator, face, watermark) run again on that view,
  scaled to 750 px wide (`sideways_inputs`), cutting only the windows whose
  anchor region was found; the thumb's readings stay those of the image as
  given. A sideways card isn't masked and has no art.
- **Half rarity.** A Classic split card's footer prints no rarity letter.
  For a split or room card read turned, the top half (the lines right of
  `half_line`, the rightmost name's left minus half an em) gives its rarity
  window: the text view is cropped from that line, scaled to 750 px wide,
  and the rarity network's reading replaces `rarity` and
  `rarityConfidence` (`half_inputs`, `Pipeline.half_rarity`), when that
  half has a type line.
- **Not a card.** A card read in view 0 only, with no `name` or `type`
  line, is `{"error": "not a card: no name or type line found"}`, for
  example a card back or a blank image.

The detector runs on each extra view of the scaled card; lines found there
are in that view's 750 px coordinates, and are scaled to the file's pixels
turned the same way for crops (step 8).

### 6. Art (`training/layout/art.py`)

- **Boxes.** `art_boxes(card, found, clear)`, with the second pass's card
  and the found lines, gives `(slot, [left, top,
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
  4. Leave out the kept pixels within `max(1, round(2 * box width / map
     width))` steps (up, down, left or right) of a pixel that is not kept or
     of the box's edge: the frame's anti-aliased edge leaks onto them
     (`training/layout/trim_edges.py`).
  5. Crop the cut to the bounds of the pixels left, so its outer rows and
     columns are art. Card Magician stretches it over the art box.
- **No map** (MSE and Card Conjurer for now): the cut is the plain crop.

### 7. Text masks (`training/detector/masks.py`)

- Only in view 0 of a card that isn't sideways (step 5). The mask is
  `framed_template(sourceTemplate, frame)`'s if `masks.json` has one (a
  Classic saga's footer sits apart from an M15 saga's), else
  `sourceTemplate`'s; a template without a mask keeps all its lines.
- `masks.json` gives each template, under `templates`, as 131 strings of
  131 `0`/`1` cells (8 px cells over a 1046×1046 square, so a landscape
  card's lines fit too).
- A line's cells, using `core_rows`:
  - text lines: core = `baseline - 0.45 em` to `baseline - 0.05 em`;
  - symbol lines: `baseline - 0.75 em` to `baseline - 0.25 em`.

  Its cells are rows `max(floor(top / 8), 0)` to `floor(bottom / 8) + 1`
  and columns `max(floor(left / 8), 0)` to `floor(right / 8) + 1`. Ends are
  exclusive, and beyond the mask is cut off, as numpy slicing does.
- Keep the line when that slice isn't empty and its mean is ≥ 0.5.

### 8. Line crops (`crop_line`, `training/recognizer/crops.py`)

1. Scale the kept lines to file px: `baseline`, `left`, `right` and `em`
   each divided by `scale`. A turned view's lines are cut from the file's
   image turned the same way.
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
- **Batching.** The v3 reader is convolutional (`config.reader.arch` is
  `conv`). Frames near a crop's right end still see the padding, so a
  crop's text can depend on how wide its batch is. Batch exactly this way
  to match the reference. Python batches across all cards of a `--batch`; the reference
  used `--batch 1`.
- **Output** `logits`: N×(W/2)×312.
- **Decode** (greedy CTC):
  1. For crop i, take the first `floor(width_i / 2)` frames.
  2. Per frame, argmax.
  3. Merge repeats, then drop blanks (token 0).
  4. Join `config.reader.tokens`, then strip `' '` (spaces only) from both
     ends.

### 10. Fields (`training/assembly/assemble.py`)

Port it line for line, with its tests. `assemble` takes the read lines
(file px, with `text`) and the `sourceTemplate`:

- split and room cards: `halves(lines of the last text view)` splits them
  at `half_line` into bottom (left) and top (right), and `assemble_parts`
  gives `parts.top` and `parts.bottom`, with empty card fields;
- aftermath cards read in two views: view `textTurns[0]` is the top part
  and `textTurns[1]` the bottom;
- everything else: `assemble(lines of textTurns[0])`. Battles give
  `defense`.

The rarity rule below takes the lines of every view.

Then `rarity(lines, card.rarity, card.rarityConfidence, card.layout,
fields.typeLine)` settles the rarity:

1. The footer's rarity letter.
2. Otherwise, a rarity letter at the start or end of the collector number.
3. Otherwise `token` for a token, and `land` for a basic land.
4. Otherwise the set symbol's rarity, which is uncertain below 0.9
   confidence.

Watch for Python behavior in it:

- **`min`/`max` with `key`:** return the first of equal values. Ties
  happen; keep that order.
- **`sorted`:** stable, with tuple keys.
- **`max(dict, key=dict.get)`:** the first key in insertion order.
- **`re.match`:** anchors at the start only; `re.sub` replaces all.
- **Character classes:** `\s`, `\d` and `\b` are Unicode-aware in Python.
  JS `\b` and `\d` are ASCII-only. Use `\p{Nd}`, and lookarounds on
  `[\p{L}\p{N}_]`, with the `u` flag.
- **`len()`** counts code points, not UTF-16 units.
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
   "frameColor"?, "meldStyle"?,
   "fields": {"name", "manaCost", "typeLine", "rulesText", "preText", "postText",
              "flavorText", "power", "toughness", "loyalty", "defense",
              "colorIndicator", "rarity", "watermark", "illustrator"}, "rarityFrom",
   "rarityUncertain"?,
   "parts"?: {"adventure" | "top" | "bottom": {...fields}}}
  ```
  - `template` is `framed_template(template, frame)`: Card Magician's
    template in the frame style seen, such as `magic/Classic/Main` or
    `magic/M20/Token`.
  - `rarityFrom` is `footer`, `number`, `layout`, `symbol` or `null`.
  - `rarityUncertain` is `true` only when the symbol's rarity was below
    0.9 confidence.
  - `frameColor` is there when the facts give one (step 4); `meldStyle`
    for a sideways card (step 5).
  - `illustrator` is the artist credit: `illustrator(lines, template)` on
    each view in turn order, the first that finds one, with the output's
    framed `template`. It takes the top `illustrator` row, sorted by
    `left`, up to a gap wider than 3 em (a split card's halves each print
    the credit), joins it as rows are joined, and on a `magic/Classic/`
    template drops one leading `Illus.` label.
  - Split, aftermath and room cards give their halves as `parts.top` and
    `parts.bottom`, with every card field but `colorIndicator`, `rarity`
    and `watermark` `null`.
- **Not a card, or an unreadable file:** `{"image", "error"}`.

## 6. Testing

- **Fixtures** (`data/port-tests/v3.2-int8/fixtures/`, made by `training/export/fixtures.py`
  from `data/samples/fixtures-v3.1/images.txt`).
  - `index.json` lists 35 images:
    - Card Magician: main, saga, saga creature, class, walker, adventure,
      leveler, token, transform and modal faces, and M15 split and room
      cards;
    - Card Magician's Classic frame (main, walker, token, saga, split), an
      M20 token and portrait battles;
    - both halves of a meld card (sideways);
    - MSE: main and walker, one at 375 px, and landscape split cards and
      battles;
    - Card Conjurer: 750 px and 2010 px;
    - a blank image (not a card).
  - Each folder holds:
    - `source.*`: the image;
    - `card.png`: the scaled card;
    - `visual-<network>.png`: the exact model inputs; `sideways-<network>.png`
      a sideways card's windows, and `half-rarity.png` a split or room
      card's half rarity window;
    - `crops/<i>.png`: the exact line crops;
    - `art-<i>.png`: the cuts;
    - `steps.json`: every step's result, down to `result`, the output
      record. `lineFacts` is the first facts pass, `textFacts` the second;
      `sideways` the views tried and the windows' logits, `half` the half
      rarity window's logits and reading, and `views` each view read (its
      turn, the lines found and the lines kept, with their text).
  - Test each step on its own:
    - pixels exactly (`card.png`, inputs, crops) for PNG sources;
    - lines and logits within about 1e-3;
    - facts, kept lines and text exactly.
- **Reference** (`data/port-tests/v3.2-int8/reference/`).
  - `images.txt` lists 525 images (absolute paths):
    - 200 Card Magician from mixed-v3r val (131 M15, 65 Classic, 4 M20);
    - 70 MSE, 10 of them rendered at 375 px;
    - 50 Card Conjurer, 10 of them at 2010 px;
    - 205 more from mixed-v3r val with rotated or sideways text: Card
      Magician split, room and battle cards and meld halves, and MSE split
      cards and battles.
  - `expected.jsonl` is `python -m training.pipeline.read --onnx dist/models/mtgrr-v3.2-int8 --batch 1`
    on them, at about 0.8 s per card.
  - Compare a port's output with
    `.venv/bin/python -m training.export.compare data/port-tests/v3.2-int8/reference/expected.jsonl <port.jsonl>`,
    which counts identical cards and lists every difference, or run
    `node inference/js/scripts/parity.js`.
- **Acceptance:**
  - every fixture's `result` is identical;
  - on the reference, at least 99% of cards are identical, and you have
    looked at every difference. Two things can cause one: a JPEG decoder a
    level off from Pillow's, or ONNX Runtime builds differing in the last
    float bits, which can flip a near-tied argmax.
  - Report the time per card.

## 7. Speed and size

- Targets: under 1 s per card; about 10 MB to download (int8 models,
  11.5 MB raw, 10.3 MB gzipped).
- Run the reader on all of a card's lines in one batch, as above. Don't
  run it per line: that's slower, and it changes results.
- Reuse the sessions across cards; creating one takes a while.

## 8. Not covered yet

The port should handle these the way the Python does today:

- MSE and Card Conjurer art maps: plain crops for now.

## 9. What v3 changed

From v1 to v3, a port needs these changes:

- Models: det-5 (18 regions), a convolutional reader with 312 tokens,
  and vis-4 with `visual-watermark.onnx` and a 12-output thumb (clear frame
  and frame style, `config.visual.frames`).
- Scaling by the short side (step 1); the type anchor from the name
  (step 3); `rarityConfidence` (step 3).
- Two facts passes, before and after reading (step 4); portrait battles
  are rotated (step 5).
- `masks.json` keys its masks under `templates` (step 7).
- The rarity rule, and the output's framed `template`, `rarityFrom` and
  `rarityUncertain` (section 5).
- Assembly: flavor splits, levelers, type-line dashes, MSE adventures and
  reversed adventure frames, Classic planeswalkers and saga chapters
  (`training/assembly/assemble.py`).

## 10. What v3.1 changed

From v3 to v3.1, a port needs these changes:

- Models: vis-5, whose thumb has 21 outputs, adding `frameColor`
  (`config.visual.frameColors`; step 3).
- `masks.json` masks are 131×131 cells (step 7).
- Views (step 5): rotated text read turned, a landscape card's footer view,
  sideways meld halves with their own windows, and the half rarity window.
- Facts give `frameColor` (step 4).
- Assembly: split and room halves, aftermath parts and battle `defense`
  (step 10).
- Output: `frameColor`, `meldStyle`, `defense`, `parts.top` and
  `parts.bottom`; no more `unread` (section 5).
- Later in v3.1, with the same models: the `illustrator` field, the
  footer view keeping `illustrator` lines (step 5), and the mask of the
  framed template (step 7).

## 11. What v3.2 changed

From v3.1 to v3.2, a port needs these changes:

- Models: vis-6, trained on frame colors that follow what Card Magician's
  frame code draws. The visual models take float32 input (step 3): with
  uint8, ONNX Runtime's WebGPU provider gave different outputs from run to
  run.
- Facts (step 4): Card Magician's M20 Emblem, Mechanic, MechanicEmblem and
  Archetypes templates and the Spotlight map are told apart by where the
  name sits (`card_magician_family`); a battle read turned whose name
  starts right of the transforming-battle symbol has the face symbol
  `battle` and the layout `transform`, as does a back triangle; no
  `frameColor` on a clear frame.
- Art (step 6): the new templates' art boxes.

## 12. What v3.2.1 changed

The models are v3.2's. Only the art masks (`art/<n>.png`) changed: they were
measured again without double-faced cards, whose face symbol's shadow
reached into the top-left of the art box and was cut out of every card's
art. M15 Main (framed and clear) and Saga changed. The art cut also leaves
out the art next to the frame and is cropped to the art left (step 6,
items 4 and 5).
