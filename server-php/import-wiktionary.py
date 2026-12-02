"""Invert simple standard Persian senses from the Kaikki English Wiktionary export."""

import argparse
import json
import re
import unicodedata
from pathlib import Path


PERSIAN = re.compile(r"[آاأؤئبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیء\u200c ]{2,55}\Z")
ENGLISH = re.compile(r"[A-Za-z][A-Za-z'-]*(?: [A-Za-z][A-Za-z'-]*){0,3}\Z")
EXCLUDE = {
    "archaic", "obsolete", "dated", "rare", "colloquial", "figurative", "slang", "dialectal",
    "literary", "poetic", "vulgar", "offensive", "pejorative", "humorous", "alt-of", "form-of",
    "Dari", "Tajik", "classical", "Classical-Persian", "regional", "nonstandard",
}
POS = {"noun": "n", "adj": "a", "adv": "x", "name": "n"}


def extract(source):
    candidates = {}
    for line in source.open(encoding="utf-8"):
        entry = json.loads(line)
        if entry.get("pos") not in POS:
            continue
        word = entry.get("word", "").strip().translate(str.maketrans("يك", "یک"))
        word = "".join(c for c in unicodedata.normalize("NFC", word) if not unicodedata.combining(c))
        if not PERSIAN.fullmatch(word):
            continue
        for index, sense in enumerate(entry.get("senses", [])):
            if EXCLUDE.intersection(sense.get("tags", [])):
                continue
            for gloss in sense.get("glosses", [])[:1]:
                if "(" in gloss or "[" in gloss or ":" in gloss:
                    continue
                glosses = re.split("[,;]", gloss)
                for order, gloss in enumerate(glosses[:5]):
                    gloss = gloss.strip().strip(".")
                    if not ENGLISH.fullmatch(gloss) or gloss.lower().startswith(("the ", "a ", "an ", "to ")):
                        continue
                    key = (gloss.casefold(), POS[entry["pos"]])
                    score = (index, order, len(glosses), len(word), word)
                    if key not in candidates or score < candidates[key]:
                        candidates[key] = score
    return candidates


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    pairs = extract(args.source)
    with args.output.open("w", encoding="utf-8") as out:
        out.write("# English|Persian|class. Adapted from English Wiktionary via Kaikki, CC BY-SA 4.0.\n")
        for (english, pos), score in sorted(pairs.items()):
            out.write(f"{english}|{score[-1]}|{pos}\n")
    print(f"{len(pairs):,} entries")
