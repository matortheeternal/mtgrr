# MTGRR

Magic: The Gathering Reverse Rendering: reads images of custom Magic cards back
into card data.

## Layout

Each top-level folder is one responsibility.

| Folder | What it does | Language |
|---|---|---|
| `harness/` | Renders training data: drives Card Magician, Card Conjurer and Magic Set Editor, records labels, builds and splits datasets | JavaScript, some Python |
| `training/` | Trains, evaluates and exports the models (detector, recognizer, visual, layout, assembly), and the reference reading pipeline | Python |
| `inference/` | Reads cards with the exported models, one folder per implementation: `inference/js/` is the npm package `mtgrr` | JavaScript |
| `eval/` | Scores a reading of a dataset split against its answer keys | JavaScript |
| `docs/` | The pipeline plan, the inference spec, the model card and the roadmap | |

Not in the repository: `dist/models/` holds the exported models to ship
(`mtgrr-v3.2.1-int8/` is the release), `data/` the datasets, renders, training
checkpoints and test data, and `.ai/` working notes and scripts.

## Setup

```sh
npm install                        # harness and eval
npm install --prefix inference/js  # the npm package
python -m venv .venv
.venv/bin/pip install -e '.[export]'
```

## Tests

```sh
npm test                 # harness and eval
npm run test:inference
npm run test:training    # training and harness/dataset (Python)
```

Training scripts run as modules from the repository root, for example
`.venv/bin/python -m training.detector.train --dataset <dir> --out data/detector/det-6`.

## Conventions

- Tests sit beside the code they test: `name.test.js`, `test_name.py`.
- Python modules use `snake_case`; JavaScript modules use `camelCase`, and
  `PascalCase` when they export a class.
- Renderer folders in `harness/` never import from each other: the designs every renderer starts from are in `harness/designs/`, and other shared code is in `harness/lib/`.
