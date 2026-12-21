# mtgrr

Reads images of custom Magic: The Gathering cards back into card data. It runs
the MTGRR models (a text detector, a line reader and a visual model) in ONNX
Runtime and assembles their output into a card record.

The models were trained on renders from Card Magician, Magic Set Editor and
Card Conjurer. They were not trained on scans or photographs of real cards.
See the [model card](https://github.com/matortheeternal/mtgrr/blob/main/docs/model-card.md)
for what they read and how accurately.

## Install

```sh
npm install mtgrr onnxruntime-node sharp
```

`onnxruntime-node` runs the models and `sharp` decodes images. Both are optional
peer dependencies: you can pass your own runtime (for example `onnxruntime-web`)
and image decoder instead.

## Read a card

```js
import { CardReader } from 'mtgrr';

const reader = await CardReader.load();
const card = await reader.read('Grizzly Bears.png');
console.log(card.fields.name, card.fields.typeLine);
await reader.dispose();
```

`read` takes an image path, or a decoded image `{ data, width, height, channels: 3 }`
with RGB bytes in `data`. It returns a record like this one:

```json
{
  "image": "Oblivious Highborn.jpg",
  "renderer": "card-magician",
  "layout": "main",
  "template": "magic/M15/Main",
  "faceSymbol": null,
  "art": [{ "slot": "artImage", "box": [56, 116, 636, 469] }],
  "fields": {
    "name": "Oblivious Highborn",
    "manaCost": "{B/G}",
    "typeLine": "Creature — Human Noble",
    "rulesText": "This creature enters tapped.\n…",
    "preText": null, "postText": null, "flavorText": null,
    "power": "2", "toughness": "1", "loyalty": null, "defense": null,
    "colorIndicator": null, "rarity": "uncommon", "watermark": null,
    "illustrator": "krusier weasley"
  },
  "rarityFrom": "footer"
}
```

`art` lists each art slot (`artImage`, or `top.artImage` and `bottom.artImage` on
split and aftermath cards) and its box, `[left, top, width, height]` in the
image's pixels. With `read(image, { art: true })`, each entry also has `png`: the
art cut out of the image as a PNG. For templates whose frame is measured, the
PNG is cropped to the art inside the frame, a couple of pixels in from its edge,
and is transparent where the frame covers a corner; otherwise it is the whole
box. Draw it stretched over the whole art box.

Other keys appear when they apply:

- `parts`: the two halves of split and room cards (`top` and `bottom`, each with its
  own fields).
- `meldStyle`: `top` or `bottom` for a half of a meld card's back face. A top half
  shows only the name and cost; a bottom half shows the rest.
- `frameColor`: the frame's colors as a Card Magician color override (`w`, `u`,
  `b`, `r`, `g`, then `h` hybrid, `m` gold, `l` land, `a` artifact, or `c`
  colorless). It is given for Card Magician renders, where the frame can show
  colors the text does not, such as a meld bottom half with no cost.
- `rarityUncertain`: set when the rarity came from the set symbol alone and the
  model was unsure.
- `error`: the image is not a card the models can read (for example, no name or
  type line was found).

## Read many cards

On a GPU, a card spends about half its time in the models and half in
JavaScript, and a `CardReader` does one at a time. A `CardReaderPool` reads
several cards at once in worker threads, so one card's JavaScript runs while
another's models run on the GPU:

```js
import { CardReaderPool } from 'mtgrr';

const pool = await CardReaderPool.load({ workers: 2, executionProviders: ['webgpu'] });
const cards = await Promise.all(paths.map(path => pool.read(path)));
await pool.dispose();
```

`read` takes the same arguments as `CardReader.read` and resolves to the same
record. Each worker loads its own copy of the models. With WebGPU on an RTX 4070
SUPER, 2 workers read a card in about 73 ms, against 142 ms for one
`CardReader`; 3 workers took 59 ms. On the CPU a pool is no faster, because the
models already use every core.

`CardReaderPool.load` takes `CardReader.load`'s options and `workers` (default
2). It downloads the models once, before it starts the workers. `ort` and
`decodeImage` cannot be sent to a worker thread, so a pool always uses
`onnxruntime-node` and `sharp`.

## Models

On first use `CardReader.load()` downloads the models' release archive (about
10 MB) from this repository's GitHub release, checks it and each model file
in it against the SHA-256 checksums in `models.json`, and caches the files in a
folder named after the release, such as `models-3.2.0`. The cache is
`$MTGRR_CACHE`, else `$XDG_CACHE_HOME/mtgrr`, else `~/.cache/mtgrr`. Each package
version uses the models it was released with; a new release downloads into a new
folder and leaves the old one in place.

To use a folder you already have, or to keep the download step out of your app:

```js
const reader = await CardReader.load({ models: '/path/to/mtgrr-v3.2-int8' });
```

```js
import { downloadModels, checkModels } from 'mtgrr/models';

const dir = await downloadModels({ cacheDir: './models' });
const failed = await checkModels(dir);
```

### Managing the cache

```js
import { listModels, removeModels } from 'mtgrr/models';

const folders = await listModels();
// [{ name: 'models-3.2.0', version: '3.2.0', dir, size: 12344043, current: true }]
await removeModels('models-3.1.0');
```

`current` marks the models this package version uses. A folder keeps the
checksums it was downloaded with, so `CardReader.load({ modelName: 'models-3.1.0' })`
uses an older cached release, and downloads its files again if any are missing.
Older models are not guaranteed to work with newer code.

## Options

`CardReader.load(options)`:

| option | default | |
| --- | --- | --- |
| `models` | download | a folder with the model files |
| `modelName` | this version's | a release in the cache, from `listModels()` |
| `cacheDir` | see above | where downloads go |
| `fetch` | `globalThis.fetch` | the function that downloads |
| `ort` | `onnxruntime-node` | an ONNX Runtime module |
| `executionProviders` | ONNX Runtime's default | for example `['webgpu']` or `['cpu']` |
| `decodeImage` | `sharp` | `async source => ({ data, width, height, channels: 3 })` |

Images are decoded the way Pillow's `convert('RGB')` decodes them: color
profiles and EXIF orientation are ignored and alpha is dropped without blending.
Results from another decoder can differ slightly.

## Lower levels

- `mtgrr/engine`: `CardReaderEngine`, which runs the three models on an image, and
  the image operations it needs (Pillow-exact resizing, crops and quarter turns).
- `mtgrr/magic`: the rules that turn the models' output into a card record
  (`readMagicCard(engine, source)`, `assemble`, `cardFacts` and the rest).
- `mtgrr/models`: the model download, checks and cache.

## License

MIT, for the code and the model weights. Magic: The Gathering is a trademark of
Wizards of the Coast. This project is not affiliated with or endorsed by
Wizards of the Coast.
