#!/usr/bin/env python3
"""Build a compact 50k English dictionary from the MIT-licensed ECDICT CSV."""

from __future__ import annotations

import argparse
import csv
import json
import math
import re
from pathlib import Path

WORD_RE = re.compile(r"^[A-Za-z]+(?:['-][A-Za-z]+)*$")
TARGET = 50_000


def number(value: object, default: float) -> float:
    try:
        result = float(str(value or "").strip())
        return result if math.isfinite(result) else default
    except (TypeError, ValueError):
        return default


def clean(value: object, limit: int) -> str:
    return " ".join(str(value or "").replace("\x00", " ").split())[:limit]


def clean_lines(value: object, limit: int) -> str:
    text = str(value or "").replace("\\n", "\n").replace("\r\n", "\n").replace("\r", "\n")
    lines = (" ".join(line.replace("\x00", " ").split()) for line in text.splitlines())
    return "\n".join(line for line in lines if line)[:limit]


def derive_pos(translation: str, supplied: str) -> str:
    if supplied:
        return supplied
    labels = {
        "n": "名词", "noun": "名词", "v": "动词", "vt": "动词", "vi": "动词", "verb": "动词",
        "a": "形容词", "adj": "形容词", "adjective": "形容词", "adv": "副词", "adverb": "副词",
        "prep": "介词", "preposition": "介词", "conj": "连词", "conjunction": "连词",
        "pron": "代词", "pronoun": "代词", "num": "数词", "int": "感叹词", "interj": "感叹词",
        "art": "冠词", "article": "冠词", "aux": "助动词", "abbr": "缩写",
    }
    found: list[str] = []
    for line in translation.splitlines():
        match = re.match(r"^([A-Za-z]+)\.", line.strip())
        label = labels.get(match.group(1).lower()) if match else ""
        if label and label not in found:
            found.append(label)
    return " / ".join(found)


def rank(row: dict[str, str]) -> tuple[float, int, str]:
    frq = number(row.get("frq"), 1_000_000_000)
    bnc = number(row.get("bnc"), 1_000_000_000)
    if frq <= 0:
        frq = 1_000_000_000
    if bnc <= 0:
        bnc = 1_000_000_000
    stars = int(number(row.get("collins"), 0)) + int(number(row.get("oxford"), 0))
    # Frequency is the primary signal; BNC, dictionary stars and alphabetic
    # ordering provide deterministic tie breakers.
    return (frq * 1000 + bnc, -stars, row["word"].lower())


def build(source: Path, destination: Path, license_source: Path | None = None) -> None:
    selected: list[dict[str, str]] = []
    seen: set[str] = set()
    with source.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        required = {"word", "translation", "exchange"}
        if not reader.fieldnames or not required.issubset(set(reader.fieldnames)):
            raise ValueError("ECDICT CSV header does not contain word/translation/exchange")
        for row in reader:
            word = clean(row.get("word"), 60)
            if not WORD_RE.fullmatch(word):
                continue
            key = word.lower()
            if key in seen:
                continue
            translation = clean_lines(row.get("translation"), 1200)
            if not translation:
                continue
            seen.add(key)
            selected.append(
                {
                    "word": key,
                    "phonetic": clean(row.get("phonetic"), 120),
                    "translation": translation,
                    "pos": derive_pos(translation, clean(row.get("pos"), 100)),
                    "exchange": clean(row.get("exchange"), 1000),
                    "definition": clean_lines(row.get("definition"), 1600),
                    "collins": int(number(row.get("collins"), 0)),
                    "oxford": int(number(row.get("oxford"), 0)),
                    "_rank": rank(row),
                }
            )

    selected.sort(key=lambda item: item["_rank"])
    chosen = selected[:TARGET]
    rows = [
        [
            item["word"], item["phonetic"], item["translation"], item["pos"], item["exchange"],
            item["definition"], item["collins"], item["oxford"],
        ]
        for item in chosen
    ]
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "v": 1, "count": len(rows), "source": "ECDICT",
        "fields": ["word", "phonetic", "translation", "pos", "exchange", "definition", "collins", "oxford"],
        "words": rows,
    }
    temporary = destination.with_suffix(destination.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
        handle.write("\n")
    temporary.replace(destination)
    if license_source:
        license_target = destination.parent / "LICENSE"
        license_target.write_text(license_source.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"Built {len(rows):,} entries: {destination} ({destination.stat().st_size:,} bytes)")


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=root / "scripts" / "ecdict.csv")
    parser.add_argument("--output", type=Path, default=root / "assets" / "dict" / "ecdict-50k.json")
    parser.add_argument("--license", type=Path, default=root / "assets" / "dict" / "LICENSE")
    args = parser.parse_args()
    build(args.source, args.output, args.license)


if __name__ == "__main__":
    main()
