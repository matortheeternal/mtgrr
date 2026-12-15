# Review of the earlier POCs

Before MTGRR there were two attempts at reading Card Magician M15 exports:
[card-ocr-poc](../../card-ocr-poc/README.md) and [card-glyph-poc](../../card-glyph-poc/README.md).
This document records what each one did, what worked, and where things went wrong.
It is meant as input to the harness and design steps, not as a design.

## Summary

| | card-ocr-poc | card-glyph-poc |
| --- | --- | --- |
| Approach | General OCR: PaddleOCR finds lines; Tesseract and Paddle read them; mana symbols matched against aligned images | Known fonts and template: fit sequences of glyph images to a black-and-white text line with dynamic programming (WASM) |
| Built | Nov 12, one afternoon, 4 commits, about 2.3k lines | Nov 12–14, 28 commits, about 2.1k lines of source code at the end |
| Corpus | 610 single-face `magic/M15/Main` exports from Underground and Pale Age | The same exports, plus 51 printed-card scans |
| Rules text | 0.67% character error rate (case-insensitive); 251/548 cards exact | 460/609 cards exact; 536/609 after quote/dash/bullet normalization |
| Other fields | Mana cost 547/548 | Name 609/609, mana cost 605/609, type 608/609, P/T 594/609 |
| Latency | About 4–4.6 s per card | Median 487 ms, p95 1.5 s |

After normalization, card-glyph-poc makes about 15 field errors per 100 cards. About
80% of them are in rules text, and P/T is second. The approach works almost perfectly
on the name, type line and mana cost. Nearly all of the remaining gap is in rules text.

## What worked

- **Known fonts and known geometry.** Fitting real glyph images from the real fonts
  solved the name and type line, and matching symbols against aligned image templates
  classified 1,121 of 1,121 mana-cost symbols correctly. Generic OCR got nothing from
  this knowledge, and that is the main reason it plateaued (as you concluded too).
- **Evaluation tooling.** Literal and normalized scores, per-card before/after
  comparison listing every card that got worse, an error inventory with overlays, and
  failure pages that show the source image next to the output. These are worth
  rebuilding.
- **Output with evidence.** Character and symbol boxes, residuals and review flags
  made the errors diagnosable.

## Where things went wrong

### 1. The labels were the source text, not what the card shows

References came from each card's project YAML, paired with whatever export already
existed in `dist/images`
([cm_dataset.py](../../card-ocr-poc/card_ocr/cm_dataset.py)). Two problems followed:

- **Rendering changes the text.** Card Magician renders straight quotes as curly
  quotes, `-` as a modal bullet or an em dash, and so on. The most common "errors" in
  the [error inventory](../../card-glyph-poc/reports/errors/summary.json) are these
  differences:
  - `"` → `“` or `”`: 142 events
  - `-` → `•`: 33
  - `-` → `—`: 20

  About 36% of the rules-text character edits (198 of 547) disappear once quotes,
  dashes and bullets are normalized.
- **Stale references.** Some YAML was newer than the export. Entrance to Eternity
  alone accounted for 53 edit events (about 5.6% of the total), and Puapua's
  reference says 4/3 while the card shows 4/4. card-ocr-poc's README says so too:
  "Some source data is newer than its export."

So a large part of the measured error was label error, and normalization was added
afterwards to compensate.

**Lesson:** generate the label at render time, from the same data that produced the
image, and record the text as it was drawn.

### 2. Too few cards, and no real holdout

There were about 610 cards from two sets, one template, and single-face cards only.
Only 73 cards had rules-text errors, which is too few to show whether a change was a
real improvement. The development/evaluation split took every tenth card, but the
evaluation results drove each iteration. The glyph-model experiments ran on "selected
diagnostic cards." Each fix was mostly judged on the cards that prompted it.

**Lesson:** generate data at scale, and keep a frozen held-out split, divided by
design or set, that development never looks at.

### 3. Labels covered whole fields only

There was no ground truth for glyph positions, font size, line breaks or baselines.
Diagnostics had to guess whether an error came from a candidate missing from the
search, a misplaced glyph, or a ranking mistake. The checkpoint notes "Sixteen omitted
tokens in these traces had no glyph to rerank at all."

Card Magician already computes the position of every character when it exports.
[drawText.js](../../card-magician/src/domain/export/cardToCanvas/drawText.js) takes a
DOM `Range` rectangle for each grapheme before painting it, so a harness can record
this for free.

### 4. The recognizer's model of rendering was a simplified approximation, and the gap was filled with heuristics

How Card Magician actually renders a card:

1. Chromium's DOM layout places the text, including line breaking and kerning.
   Card Magician's auto-fit components choose the font size.
2. `cardToCanvas` paints **one grapheme at a time** with `fillText` at those
   positions, with grayscale anti-aliasing, at scale 2.
3. The text is composited over a textured frame, and on some templates over art.
4. The result is encoded with the project's export settings. For Underground that
   is JPEG at quality 0.92.

What card-glyph-poc's model did instead:

- Turn the image black and white at a fixed threshold (115).
- Rasterize glyphs with `@napi-rs/canvas` at four quarter-pixel phases.
- Score each glyph on its own, with no combined rendering.
- Allow the spacing between glyphs to vary by up to ±1 px, with a flat penalty.
- Charge a constant cost per glyph.
- Estimate the font size and baselines from the image.

(See [search.c](../../card-glyph-poc/src/wasm/search.c).)

Most of the "recognition corrections" in its README patch a specific difference
between those two descriptions:

| Correction | Difference it covers |
| --- | --- |
| Pruning windows that depend on glyph bearings (italic apostrophe, negative-bearing italic `f`) | Glyphs scored alone, without the true layout |
| Second pass for `l`/`I`/`1`/`L` that weights terminal pixels six times as much | Thresholding throws away the anti-aliasing that distinguishes them |
| Merging `‘‘` into `“`, and `––` into `—` | Per-glyph costs and jitter make two narrow marks score better than one wide one |
| Dropping glyphs whose removal doesn't increase the combined error | Glyphs scored alone can claim credit for the same ink |
| Clearing descender ink from the line above | Line windows aren't separated the way the renderer separates them |
| Ink-adaptive thresholds | Scans, which are now out of scope |

Source code grew from 843 lines at the first working multiline recognizer to 2,131
lines, in modules named `confusables`, `compounds`, `replacement`, `redundancy`,
`occlusions`, `policies` and `verification`. That matches the "lack of algorithmic
fidelity" you described. Each fix was locally reasonable, but none of them closed
the underlying gap between model and renderer.

**Lesson:** check the forward model against the renderer before working on search.
On generated data where the true text is known, the true glyph path should score
better than every alternative. Where it doesn't, no amount of search or heuristics
will fix the result, and the harness makes this cheap to measure.

### 5. Optimization came before accuracy

From about 09:25 to 13:03 on Nov 13, the commits were about speed:

- a batched WASM scorer
- an ink cache
- indexed batching
- persistent WASM DP
- guarded column filtering
- neural batching probes
- proving the faster paths gave identical results

During that window the total code under `src`, `tasks` and `test` grew from about
1.8k to 4.3k lines before a large refactor. All of it happened while at most about
half of the cards had exactly correct rules text (317/609 literal, recorded
afterwards in `notes-2.md`).

### 6. Scope drift into scans

Archived and fresh printed-card scans, a printed-card template, and ink-adaptive
thresholds all took effort away from exports. Scans are now out of scope.

### 7. The neural comparison doesn't answer the question

The only neural baseline was off-the-shelf PP-OCRv3 with no fine-tuning. It says
nothing about whether a small recognizer trained on renders of our exact fonts would
work. That question is still open, and it becomes testable once the harness produces
labeled data at scale.

## What this means for the Card Magician harness

- **Record labels from the render.** Record the text as drawn (after quote, dash and
  bullet substitution, name substitution and auto reminder text). Also record the
  source fields, so either can be scored.
- **Record per-character geometry,** read from the same layout pass that paints the
  image. For each character: the character itself, font, size, style, box, baseline,
  line index and field. Also record each field's auto-fit font size and each field's
  box.
- **Always render fresh** from the input data. Never pair an old export with current
  project files.
- **Stamp provenance on every sample:** the Card Magician commit, template ID, a hash
  of the font files, and the export settings (scale, format, quality).
- **Optional layers:** the same card rendered with empty text fields gives the
  background under the text. That helps background modeling and per-field masks.
- **Breadth:** take designs from EggHub and local projects, cover every M15 layout,
  and hold out a split by design or set before any development starts.
- **Measure throughput early,** since it sets how large the datasets can get.

## Questions this review raised

- How much of card-glyph-poc's remaining error comes from the model and how much
  from the search? The harness can answer this directly: on generated cards, score
  the true glyph path under its model and compare it with the path the search found.
- Does every export path (scale 2, JPEG and PNG, double-faced sheets) go through
  `cardToCanvas`? The harness should verify this rather than assume it.
