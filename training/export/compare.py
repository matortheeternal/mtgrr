"""Compares a port's output with pipeline/read.py's on the same images
(docs/inference.md): how many cards are identical, and every difference.

    .venv/bin/python -m training.export.compare data/port-tests/v3.2-int8/reference/expected.jsonl port.jsonl

Cards are matched by "image". Art boxes may differ by a pixel; everything
else must be equal.
"""
import argparse
import json


def records(path):
    with open(path) as file:
        return {row['image']: row for row in map(json.loads, filter(str.strip, file))}


def differences(want, got, path=''):
    """[(path, wanted, got)] where two records differ."""
    if isinstance(want, dict) and isinstance(got, dict):
        found = []
        for key in sorted(set(want) | set(got)):
            found += differences(want.get(key), got.get(key), f'{path}.{key}' if path else key)
        return found
    if isinstance(want, list) and isinstance(got, list) and len(want) == len(got):
        if path.endswith('.box') and all(isinstance(v, (int, float)) for v in want + got):
            return [] if all(abs(a - b) <= 1 for a, b in zip(want, got)) else [(path, want, got)]
        found = []
        for index, (a, b) in enumerate(zip(want, got)):
            found += differences(a, b, f'{path}[{index}]')
        return found
    return [] if want == got else [(path, want, got)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('expected')
    parser.add_argument('got')
    args = parser.parse_args()
    expected, got = records(args.expected), records(args.got)
    missing = [image for image in expected if image not in got]
    same, changed = 0, []
    for image, want in expected.items():
        if image in got:
            found = differences(want, got[image])
            if found:
                changed.append((image, found))
            else:
                same += 1
    for image, found in changed:
        print(image)
        for path, want, have in found:
            print(f'  {path}: expected {json.dumps(want, ensure_ascii=False)}, got {json.dumps(have, ensure_ascii=False)}')
    extra = [image for image in got if image not in expected]
    print(f'{same} of {len(expected)} identical, {len(changed)} different, {len(missing)} missing'
          + (f', {len(extra)} not in the reference' if extra else ''))


if __name__ == '__main__':
    main()
