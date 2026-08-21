# Deployment log

Production project: Supabase `sypbqpkvwzzvazcpjptu`, Vercel `bellingham-bashers-s2`.

- App URL: https://bellingham-bashers-s2.vercel.app
- Edge Function URL: https://sypbqpkvwzzvazcpjptu.supabase.co/functions/v1/bashers-app

## 2026-08-21 — capped set format, standings, round picker

Set format for the whole event: **best of 3, sets to 15, hard cap at 17**.

| Component | Version | Change |
| --- | --- | --- |
| migration `set_format_cap` | applied | Added `matches.points_cap`, `set_is_complete()`, rewrote `finish_match_set()`. Set all matches to 3 / 15 / 15 / cap 17. |
| `scorer-live` | v5 | `setRequirement()` honours the cap; finish-set error text names it. |
| `match-admin` | v8 | Accepts `bestOf` / `pointsToWin` / `decidingPoints` / `pointsCap` on create and update; `allowedRound` gained Qualifier, Eliminator, Playoff; five-team auto-setup now writes 15 / 15 / cap 17. |
| `bashers-app` artifact | rows in `frontend_artifacts_runtime` | Standings table with PF/PA/Diff, per-match Sets/Points/Cap editor, target shown on the live scoring card, corrected round picker. |

### Why the cap needed a schema change

The pre-existing rule was win-by-two with no ceiling. Adding a 17 ceiling on top
of that makes 16-16 unplayable: every further point leaves the set unfinishable
(lead below two) while `scorer-live` already refuses to add points once a side
is at or past the target. `set_is_complete()` resolves it by ending the set the
moment either side reaches the cap.

Verified in the database against a scratch match: 16-16 refused, 17-16 finished
and recorded as `17-16`, a following 15-13 completed the match 2-0 to the
correct winner. The scratch match and its events were deleted afterwards.

### Data note

Match 188 was a test match left `complete` with `round='League'`, so it counted
toward League standings. Its round was changed to `Friendly`, which excludes it
from the table while preserving its 55 events and 57 audit rows. To restore it:
`update matches set round='League' where match_no=188;`

## Source mirroring

`supabase/functions/bashers-app/index.ts` and `supabase/functions/scorer-live/index.ts`
match what is deployed. `supabase/functions/match-admin/` currently holds only
`set_format_patch.ts`, the reference copy of the validation added in v8; the full
v8 `index.ts` has not been mirrored back into the repo yet. Retrieve it with the
Supabase MCP `get_edge_function` tool (or `supabase functions download match-admin`)
before making further changes to that function.

## 2026-08-21 17:43-17:58 — incident: 500 on every page load

The artifact upsert wrote a corrupted `part_no = 2`. The chunk had the correct
length but different content, so the reassembled base64 was invalid and
`gunzipSync` threw inside the Edge Function, which returned its catch-all 500
for roughly fifteen minutes.

The post-deploy check at the time compared total length and the trailing
characters, both of which a same-length corruption preserves, so the bad write
looked fine. Re-writing part 2 restored service immediately.

Prevention: `build_artifact.py` now gzips with `mtime=0` so a rebuild is
byte-reproducible, and prints the md5 the stored payload must have. Compare that
digest to `md5(string_agg(payload,'' order by part_no))` after every deploy —
length alone does not catch this.

## 2026-08-21 — rollback safety net

Added `backup_app_artifact()`, `restore_app_artifact()` and
`app_artifact_status()` (migration `20260821_artifact_backup_and_restore.sql`).
The live artifact is mirrored under `bashers_revised_gzip_b64_backup`; promoting
it back is `select * from restore_app_artifact();`. The copy runs inside the
database, so no payload crosses the wire and it cannot be corrupted the way a
pasted deploy can. See `ROLLBACK.md`.

Backup blessed at digest `3bb8e9f7876fb270b1fabdab50e5e31b` (5 parts, 21880
chars), matching the live artifact.

Restore was tested on a scratch key rather than assumed: a chunk was corrupted
with same-length content, `restore_app_artifact()` was called, and the digest
returned to its original value.

## Not deployed: bashers-app-backup

`supabase/functions/bashers-app-backup/index.ts` is written but **has never been
deployed or run**. There is currently no backup URL.

It exists because cloning the main function is impractical: `bashers-app` is
1.7MB, almost all of it embedded images, and the deploy tool takes the source as
a literal argument. Its *output*, however, is a self-contained page that pulls
live data from Supabase at runtime, so this function caches that output instead
and serves it. `GET` returns the cached snapshot; `POST` with an admin PIN
refreshes it from the main function, keeping the previous snapshot if the fetch
looks wrong so a broken main app cannot overwrite a good backup.

Before trusting it: deploy with `verify_jwt=false`, POST once with an admin PIN
to seed the snapshot, then confirm a GET returns the app and not the 503
placeholder.

The tested rollback (`select * from restore_app_artifact();`, see `ROLLBACK.md`)
is unaffected and remains the working recovery path.
