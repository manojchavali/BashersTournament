#!/usr/bin/env python3
"""Check that app/bashers-app.html still satisfies every Edge Function patch anchor.

The `bashers-app` Edge Function rewrites the artifact with ~30 sequential
exact-string replacements and throws if an anchor is missing, which turns the
whole app into a 500. This script re-derives the anchors from the deployed
function source and reports any that an edit has broken.

The rule it enforces: an anchor that the baseline artifact satisfied must still
be satisfied. Anchors absent from the baseline are produced by earlier patches
in the chain, so they are expected to be absent here too.

Usage:
    python3 tools/verify_patches.py
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
FUNCTION = ROOT / "supabase" / "functions" / "bashers-app" / "index.ts"
CURRENT = ROOT / "app" / "bashers-app.html"
BASELINE = ROOT / "app" / "bashers-app.v60-baseline.html"


def read_js_string(source: str, start: int) -> str:
    """Read the JS string literal opening at `start` (which indexes its quote)."""
    i, escaped, buf = start + 1, False, ""
    while i < len(source):
        char = source[i]
        if escaped:
            buf += char
            escaped = False
        elif char == "\\":
            buf += "\\"
            escaped = True
        elif char == '"':
            break
        else:
            buf += char
        i += 1
    return json.loads('"' + buf + '"')


def find_array_end(source: str, start: int) -> int:
    depth, i, in_string, escaped = 0, start, False, False
    while i < len(source):
        char = source[i]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char == "[":
            depth += 1
        elif char == "]":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise ValueError("unterminated patch array")


def collect_anchors(source: str) -> list[str]:
    anchors: list[str] = []
    for match in re.finditer(r"const \w*[Pp]atches=(\[)", source):
        start = match.start(1)
        array = json.loads(source[start:find_array_end(source, start) + 1])
        anchors.extend(patch["from"] for patch in array)
    for match in re.finditer(r'html\.replace\("', source):
        anchors.append(read_js_string(source, match.end() - 1))
    return anchors


def main() -> int:
    source = FUNCTION.read_text(encoding="utf-8")
    current = CURRENT.read_text(encoding="utf-8")
    baseline = BASELINE.read_text(encoding="utf-8")

    anchors = collect_anchors(source)
    required = [a for a in anchors if a in baseline]
    broken = [a for a in required if a not in current]

    print(f"anchors found: {len(anchors)}  required by baseline: {len(required)}")
    for anchor in broken:
        print(f"\nBROKEN ANCHOR:\n  {anchor[:200]!r}")

    if broken:
        print(f"\n{len(broken)} anchor(s) broken - deploying this would 500 the app.")
        return 1

    print("all baseline anchors intact")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
