#!/usr/bin/env python3
"""Rebuild the Supabase-hosted app artifact from app/bashers-app.html.

The deployed UI is NOT served from a normal web build. It is stored gzipped +
base64-encoded, split across rows of the `frontend_artifacts_runtime` table, and
reassembled at request time by the `bashers-app` Edge Function, which then
applies a long chain of exact-string patches to it.

Two consequences matter when editing app/bashers-app.html:

1. The Edge Function throws (and the whole app 500s) if any patch anchor string
   is no longer found. Run tools/verify_patches.py before deploying.
2. Changes reach production by rewriting the DB rows, not by deploying code.

Usage:
    python3 tools/build_artifact.py                # writes build/upsert_artifact.sql
    python3 tools/build_artifact.py --chunk 5200   # override chunk size
"""

import argparse
import base64
import gzip
import io

import hashlib
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "app" / "bashers-app.html"
OUT_DIR = ROOT / "build"
ARTIFACT_KEY = "bashers_revised_gzip_b64"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--chunk", type=int, default=5200)
    args = parser.parse_args()

    html = SOURCE.read_text(encoding="utf-8")

    # mtime=0 keeps the gzip byte-identical across rebuilds. gzip.compress()
    # stamps the current time into the header, so the same HTML would otherwise
    # produce a different digest every run and the post-deploy md5 check below
    # could never be trusted.
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", compresslevel=9, mtime=0) as handle:
        handle.write(html.encode("utf-8"))
    payload = base64.b64encode(buffer.getvalue()).decode("ascii")

    # A corrupted artifact takes production down, so prove the round trip here.
    restored = gzip.decompress(base64.b64decode(payload)).decode("utf-8")
    if restored != html:
        print("round-trip check failed: refusing to emit SQL", file=sys.stderr)
        return 1

    if "'" in payload:
        print("payload contains a quote: refusing to emit SQL", file=sys.stderr)
        return 1

    parts = [payload[i:i + args.chunk] for i in range(0, len(payload), args.chunk)]
    values = ",\n".join(f"({i},'{part}')" for i, part in enumerate(parts))

    # Upsert rather than delete-then-insert: a single statement cannot see its
    # own delete, and it keeps the artifact readable throughout the write.
    sql = (
        f"insert into frontend_artifacts_runtime(artifact_key,part_no,payload)\n"
        f"select '{ARTIFACT_KEY}', v.n, v.p from (values\n{values}\n) as v(n,p)\n"
        f"on conflict (artifact_key,part_no) do update "
        f"set payload=excluded.payload, updated_at=now();\n"
        f"delete from frontend_artifacts_runtime "
        f"where artifact_key='{ARTIFACT_KEY}' and part_no >= {len(parts)};\n"
    )

    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / "upsert_artifact.sql").write_text(sql, encoding="utf-8")
    print(f"html={len(html)} b64={len(payload)} parts={len(parts)}")
    print(f"wrote {OUT_DIR / 'upsert_artifact.sql'}")

    # Checking the SQL file proves nothing about what actually landed. A single
    # mangled chunk keeps the total length intact and still breaks gunzip, which
    # takes the app down with a 500, so compare this digest against the stored
    # rows after running the SQL.
    digest = hashlib.md5(payload.encode("ascii")).hexdigest()
    print()
    print(f"expected md5 of the stored payload: {digest}")
    print("after deploying, confirm the database agrees:")
    print("  select md5(string_agg(payload,'' order by part_no))")
    print(f"  from frontend_artifacts_runtime where artifact_key='{ARTIFACT_KEY}';")
    print("a mismatch means the write was corrupted - find the bad chunk with:")
    print("  select part_no, md5(payload) from frontend_artifacts_runtime")
    print(f"  where artifact_key='{ARTIFACT_KEY}' order by part_no;")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
