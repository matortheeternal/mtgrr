# Recognition pipeline plan

Agreed 2026-12-15. This is a plan of direction, not a design: implementation
choices are made during execution, as the data shows what is hard.

## Goal for this phase

Show that the targets are reachable in the best case: Card Magician M15 exports
(all layouts), measured on the held-out test split of `cm-m15-v1`.

- About 1 error per 100 card images on the primary fields: template/layout,
  name, mana cost, rarity, type line, rules text, P/T, loyalty, color indicator.
  The rules/flavor split must be right.
- Every image gets an answer. Flagging uncertain cards for review is a later
  user-experience question, not part of this target.
- Under 1 s per card is the hard limit; speed is a sanity check here, not a
  design driver.
- Other renderers (MSE, Card Conjurer) are out of scope for this phase.

## Error budget

A test image carries about 223 characters of primary-field text, 178 of them
rules text (mean; p90 rules text is 320). One error per 100 cards therefore
needs roughly one wrong character in 22,000 (99.995% character accuracy) if
errors were independent. Typical line recognizers reach 99.5–99.9% on clean
text, so a recognizer alone is not expected to be enough. This shapes the
pipeline more than anything else.

## Stages

1. **Template classifier.** Picks the template and layout (and face).
2. **Regions.** Known positions per template, or a detector where auto-fit or
   layout moves them.
3. **Line recognizer.** Reads text lines; mana and other symbols are tokens in
   its vocabulary, so inline symbols and mana costs share one reader.
4. **Assembly.** Turns read lines into fields: paragraph breaks versus wrapping,
   rules versus flavor, reminder text, saga chapters, loyalty costs, leveler
   boxes, split and aftermath halves, adventure pages. Mostly deterministic
   once the template is known, but a large part of the challenge, so it is
   built and tested as its own unit.
5. **Verifier.** Re-rasterizes predicted text in the known fonts and compares
   it with the pixels, to find (and choose between) wrong readings. Expected to
   provide the last order of magnitude.

## Line detection

Stage 2 is a line detector (`training/detector/`), not fixed regions: auto-fit and
layout move lines too much for fixed positions to be exact.

- **Model.** A small U-Net (5.4M parameters) over the whole card at native
  size. At half resolution it predicts each line's core (its x-height band,
  or the middle of a mana cost's symbols, so neighbouring lines never touch),
  and on core pixels the distance to the baseline and the font size, both in
  em, and a region class: name, cost, type, rules, flavor, pre, pt, loyalty
  and loyaltyCost.
- **Lines from maps.** Each connected core blob is one line. Its baseline and
  font size are medians over the blob, its region is a vote, and its crop
  follows the recognizer's crop geometry. With perfect maps this recovers
  every labelled line of v2 val exactly.
- **Text masks.** Art can contain text: map names, or a scan of another card.
  A line is dropped when its core lies outside every place where training
  labels of the same template ever had text (`training/detector/masks.py`). The
  template comes from the labels until the template classifier exists.
- **Rotated text** (split, aftermath and room halves) is left to the template
  stage, which will turn those halves upright first.

First results on `cm-m15-v2` val (2,119 images), read by crnn-2:

| | primary errors per 100 |
|---|---|
| crnn-2 on labelled crops (oracle) | 0.57 |
| det-1 → crnn-2 | 2.36 |
| det-1 + text masks → crnn-2 | 1.93 |

Detection is 15.7 ms per image. Of the remaining end-to-end errors, most are
planeswalker loyalty costs, which the labels joined to their ability's line
only when the baselines happened to match (fixed in the labels; det-2), and
misreads of detector crops that the recognizer reads correctly from labelled
crops, because it is sensitive to framing (to be fixed by training it on
jittered crops).

## Measurement

- **Scorer first.** Image-level exact match on the primary fields, with errors
  per 100 images, broken down by field and layout. Scored against the answer
  keys, which are checked against the drawn text.
- **Oracle tests per stage.** The render labels hold exact module boxes and
  every glyph's position, font, size and ink box. Each stage is tested with
  ground truth from the labels standing in for the stages before it, so every
  error is attributed to the stage that made it.
- **Baseline.** card-glyph-poc on a small test subset (it is too slow for the
  whole split).
- Development uses train and val. The test split is for milestone
  measurements only.

## Baseline

card-glyph-poc (edbbc59) on 200 seeded `main` images from the `cm-m15-v1` test
split (`eval/baselines/glyphPoc.js`; fields it does not read are copied from
the key):

- Strict score: 98.5 errors per 100 images. The POC does no assembly: it
  returns visual line wraps rather than paragraphs and reads flavor text as
  rules text, so nearly every image fails on structure.
- Reading only (text box, line structure ignored): 28 of 200 images wrong
  (86% exact), 0.38% character error rate, in line with its own earlier
  numbers. Median 604 ms per image, p95 1.3 s.
- Type line: 17 errors, mostly the set symbol (now varied) read as stray
  glyphs. Mana-cost errors are notation (`{W/G}` for CM's `{G/W}`).

## Order

1. Scorer, and the glyph-POC baseline on a test subset.
2. Recognizer on ground-truth line crops: the riskiest assumption is whether
   reading can approach 99.995%, so it is tested first.
3. Assembly on ground-truth lines.
4. Template classifier and regions.
5. End to end on the test split; add the verifier and correction where the
   scores show the errors are.
