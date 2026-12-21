# Todo

Small tasks toward the roadmap's stops (`roadmap.json`). The roadmap names
the high-level steps; what it takes to finish them goes here.

The first release reads English designs. Accented letters and other
languages are out of scope until after it: the scorer counts text with a
letter outside ASCII but doesn't score it.

## Ready to ship

- [x] Transforming battles: a battle whose turned name sits right of the
  battle symbol, and a back triangle, read as transforming.
- [x] Layout rules for Card Magician's M20 Emblem, Mechanic, MechanicEmblem
  and Archetypes templates and the Spotlight map.
- [x] Visual models take float32 input (v3.2): with uint8, ONNX Runtime's
  WebGPU provider gave different outputs from run to run.
- [ ] Upload the v3.2 models as the GitHub release `models-v3.2`.
- [ ] `CardReaderPool` on WebGPU: in about 1,440 cards compared with one
  `CardReader`, 4 records differed in 2 runs (one illustrator read `axx`
  for `axxx`). Find whether it is the pool, the int8 weights' dequantizing
  on the GPU, or a single reader too: read about 1,000 cards three times
  each, single and pool, int8 and float32, and count disagreements with
  the majority.
- [x] Scorer: MechanicEmblem's emblem and reminder layouts, drawn alike,
  score as one; the Mechanic template's subtitle is its preText.
- [ ] Watermarks: render Card Magician's newer flat tints in the training
  cards, retrain, and score watermarks again.
- [ ] Frame color: the remaining errors are mostly M15 two-color gold and
  hybrid frames.
- [x] Card Magician import: the battle and back-triangle face symbols.
- [x] Card Magician import: art crops, cut out by the mtgrr package.
- [ ] Archetypes cards: line breaks inside their rules text (3 in
  validation).
- [ ] Card Magician tests that import real exported cards (Card Magician and
  MSE projects) and compare them with the cards' stored values, or with a
  direct import of the MSE project.
- [x] MSE test split errors: 24 of 95 were the oracle splitting off an
  empty saga chapter MSE draws as "II, III", 3 accented credits.
- [ ] MSE: token names in spaced capitals lose spaces or come out reordered
  ("DROPSHIP XT"); squeezed long names; small-caps credits lose spaces;
  aftermath cards.

## For the next training

- Cards with only flavor text.
- More templates.
