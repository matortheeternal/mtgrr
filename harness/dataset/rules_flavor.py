"""Finds images whose rules text is set as flavor text.

A few designs put their abilities in the flavor text field and leave the
rules text empty, so the card prints its rules in italics, below where the
flavor bar would go. Their answer keys and labels then call rules text
flavor, which teaches a reader to call italics flavor and scores a right
reading of the card as wrong. Such images are left out of datasets
(mixed.py) from mixed-v4 on.

A card (or a part of one: an adventure, a split half) is flagged when it has
flavor lines and no rules lines, and its flavor reads like rules: a mana or
tap symbol, or a phrase abilities use ("enchant creature", "at the beginning
of", "draw a card", a keyword ending a line), and no quotation or
attribution. On mixed-v3 that is 3 val and 2 train Card Magician images and
an MSE render of one of the val designs, and nothing else; flavor beside rules text that merely uses such phrases
("whenever the winter winds pass") is left alone.

    .venv/bin/python harness/dataset/rules_flavor.py data/datasets/mixed-v3 [split...]
"""
import json
import os
import re
import sys
from collections import defaultdict

RULES = re.compile(
    r'\{[^}]+\}|\b(?:enchant (?:creature|land|artifact|permanent|player)|at the beginning of|whenever'
    r'|when (?:this|it|~|.{0,30}) enters|you may (?:pay|play|cast)'
    r'|target (?:creature|player|opponent|permanent|spell)|draw (?:a|two|three|x) cards?|\+1/\+1 counter'
    r'|sacrifice (?:a|an|this|it)|(?:flying|trample|haste|vigilance|lifelink|deathtouch|reach|menace)(?:,|$))',
    re.I | re.M)
QUOTED = re.compile(r'^[“"‘\'(]|[”"’]$|—\s*\w')


def part_of(region):
    """'adventure.Text/flavor' -> ('adventure', 'Text/flavor'); 'Text/rules' -> ('', 'Text/rules')."""
    part, _, rest = region.rpartition('.')
    return part, rest


def flagged_images(lines):
    """{image: flavor text that reads as rules} for one split's label lines."""
    flavor, ruled = defaultdict(list), set()
    for line in lines:
        part, region = part_of(line['region'])
        key = (line['image'], part)
        if region.endswith('/flavor'):
            flavor[key].append(line)
        elif region.endswith('/rules'):
            ruled.add(key)
    flagged = {}
    for key, found in flavor.items():
        if key in ruled:
            continue
        found.sort(key=lambda line: (line['box'][1], line['box'][0]))
        text = '\n'.join(line['text'] for line in found)
        if RULES.search(text) and not QUOTED.search(text.strip()):
            flagged[key[0]] = text
    return flagged


def main():
    dataset, splits = sys.argv[1], sys.argv[2:] or ['train', 'val', 'test']
    for split in splits:
        path = os.path.join(dataset, 'lines', f'{split}.jsonl')
        if not os.path.exists(path):
            continue
        with open(path) as file:
            flagged = flagged_images(json.loads(line) for line in file if line.strip())
        print(f'{split}: {len(flagged)} images')
        for image, text in sorted(flagged.items()):
            print(f'  {image}\n    {text[:100]!r}')


if __name__ == '__main__':
    main()
