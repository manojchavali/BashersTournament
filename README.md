# Bellingham Bashers S2

Tournament app for a one-day, 5-team volleyball event. This repository captures
the production source that previously existed only inside Supabase.

Handoff context lives in `DEVELOPER_HANDOFF.md`, `START_HERE.md` and
`ARCHITECTURE.md`. This file documents how the app is actually built and shipped,
which is unusual enough to read before making any change.

## How the app is really served

There is no conventional frontend build. The chain is:

```
frontend_artifacts_runtime  (gzip + base64 UI, split across rows)
        |
        v
bashers-app Edge Function   (reassembles it, then rewrites it via ~30
        |                    exact-string patches that add scoring controls,
        |                    branding, the Game Center, waivers, v60 layout)
        v
https://sypbqpkvwzzvazcpjptu.supabase.co/functions/v1/bashers-app
```

The Vercel project is a thin loader in front of that function, so a Vercel
deployment alone does not contain the app.

That loader is `api/app.js`, with `vercel.json` rewriting every path to it:

```
https://bashers-tournament.vercel.app/*
        -> api/app.js  -> https://sypbqpkvwzzvazcpjptu.supabase.co/functions/v1/bashers-app
```

**The Edge Function URL cannot render the app in a browser, and a plain rewrite
to it cannot either.** Supabase's gateway overrides whatever the function sets
and returns HTML from `*.supabase.co` as:

```
content-type: text/plain
x-content-type-options: nosniff
content-security-policy: default-src 'none'; sandbox
```

That is their abuse protection for the shared domain. `bashers-app` sets
`text/html; charset=utf-8` and the gateway replaces it. The browser then prints
the source instead of rendering it — `nosniff` forbids it from correcting the
type — and the `sandbox` CSP would block every script even if it did render.

A `vercel.json` rewrite proxies those headers through verbatim, so it inherits
the whole problem. `api/app.js` exists to strip them: it fetches the function
and re-emits the body under its own `text/html`, deliberately not copying the
upstream `content-type`, `nosniff` or CSP. Verify with the headers, not the
status code — the broken version also returns `200` with the correct HTML in the
body.

Only the HTML is proxied; the page's own calls go straight to Supabase from the
browser via the absolute `SB` base defined in the artifact (`/rest/v1/...` and
`/functions/v1/...`), which the Edge Functions allow with
`Access-Control-Allow-Origin: *`. Nothing in the page assumes same-origin, which
is what makes the proxy safe.

`no-store` is deliberate: the UI ships by rewriting database rows, so a cached
copy at the edge would keep serving the previous artifact after a deploy.

Until 2026-08-21 no loader existed and the production URL answered every request
with `404 NOT_FOUND`.

Two consequences drive everything below:

- **The UI ships by rewriting database rows**, not by deploying code.
- **The Edge Function throws if any patch anchor string is missing**, and a
  missing anchor turns the entire app into a 500. Editing the artifact is
  therefore only safe if every anchor still matches afterwards.

## Layout

| Path | What it is |
| --- | --- |
| `api/app.js` | The Vercel loader: proxies the Edge Function under a renderable `text/html`. |
| `vercel.json` | Rewrites all paths to `api/app.js`. |
| `app/bashers-app.html` | The editable UI artifact. **Change this.** |
| `app/bashers-app.v60-baseline.html` | The artifact as deployed at v60, for anchor checking. Do not edit. |
| `supabase/functions/bashers-app/index.ts` | The deployed Edge Function (v60), including the patch chain. |
| `tools/build_artifact.py` | Rebuilds the artifact and emits the upsert SQL. |
| `tools/verify_patches.py` | Fails if an edit broke a patch anchor. |
| `tools/decode_artifact.py` | Decodes a base64 artifact back to HTML. |

## Changing the UI

```bash
# 1. edit app/bashers-app.html
# 2. prove no patch anchor broke - this is the step that prevents a 500
python3 tools/verify_patches.py

# 3. syntax-check the app's script block
python3 - <<'PY'
import re, pathlib, subprocess
html = pathlib.Path('app/bashers-app.html').read_text()
script = re.findall(r'<script>(.*?)</script>', html, re.S)[0]
pathlib.Path('build/check.js').write_text(script)
PY
node --check build/check.js

# 4. generate the SQL
python3 tools/build_artifact.py     # -> build/upsert_artifact.sql
```

Then run `build/upsert_artifact.sql` against the project (SQL editor, or the
Supabase MCP connector).

**Always verify the write.** `build_artifact.py` prints the md5 the stored
payload should have; compare it against the database:

```sql
select count(*) as parts, md5(string_agg(payload,'' order by part_no)) as md5
from frontend_artifacts_runtime where artifact_key='bashers_revised_gzip_b64';
```

Checking only the length is not enough. A chunk can be corrupted in transit and
still have the right length, which leaves the total length and the visible tail
looking correct while `gunzipSync` fails inside the Edge Function and every page
load returns 500. That has happened. If the digests disagree, find the bad chunk:

```sql
select part_no, md5(payload) from frontend_artifacts_runtime
where artifact_key='bashers_revised_gzip_b64' order by part_no;
```

and re-write just that row. The build is reproducible (the gzip is stamped with
`mtime=0`), so rebuilding from the same HTML always yields the same digest.

To roll back, re-run the same flow against
`app/bashers-app.v60-baseline.html`.

## Scoring model

Worth knowing before touching standings: `finish_match_set()` resets
`matches.points_a` / `points_b` to `0` when a match completes. Per-set scores
survive only in `match_sets`, so any points-based table must read that table,
which `load()` now fetches alongside teams/players/matches/seasons.

League standings count only `status='complete'` matches with `round='League'`,
and rank by wins, then point differential, then points scored, then name.

## Rounds

The playoff logic in the Edge Function (`feedText`, `playoffLabel`) understands
`League`, `Qualifier`, `Eliminator`, `Playoff` and `Final`. Creating a match with
any other round leaves it outside the bracket, so the admin round picker offers
exactly those, plus `Friendly` for non-counting matches.

## Network note

Supabase and Vercel APIs are unreachable from some sandboxed environments
(`api.supabase.com` and `*.supabase.co` return a 403 at the egress proxy). In
those environments use the Supabase MCP connector rather than the CLI, and
verify changes with `tools/verify_patches.py` plus a local replay of the patch
chain instead of fetching the live page.
