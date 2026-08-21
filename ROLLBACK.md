# If the app breaks

Run this in **Supabase Dashboard → SQL Editor** (project `sypbqpkvwzzvazcpjptu`).
It restores the last known-good UI in a couple of seconds. No deploy, no CLI.

```sql
select * from restore_app_artifact();
```

Then hard-refresh the app. That is the whole procedure.

## Check what is live

```sql
select * from app_artifact_status();
```

Two rows come back. `bashers_revised_gzip_b64` is what the site serves;
`bashers_revised_gzip_b64_backup` is the known-good copy. When their `digest`
values match, the live UI is the backed-up one.

## Bless a new version as the backup

Only after you have loaded the app and confirmed it works:

```sql
select * from backup_app_artifact();
```

This overwrites the backup with whatever is currently live, so never run it
while the site is misbehaving — that would save the broken version.

## What this does and does not cover

Covers the UI artifact, which is where a bad deploy has actually taken the site
down. The copy happens inside the database, so no payload crosses the network
and cannot be corrupted in transit the way a pasted deploy can.

Does not cover the Edge Functions (`bashers-app`, `scorer-live`, `match-admin`)
or the database schema. To roll a function back, redeploy the previous version
from `supabase/functions/<name>/index.ts` in this repo. Function versions at the
time of writing are recorded in `DEPLOYMENTS.md`.

## Symptom guide

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Every page load returns 500 | Corrupted or bad artifact write | `select * from restore_app_artifact();` |
| Page loads but a feature is broken | Artifact content, or an Edge Function | Restore the artifact first; if it persists, the function is at fault |
| Scoring rejects a valid score | `scorer-live` or `finish_match_set` | Check the set format on the match: `select match_no, best_of, points_to_win, deciding_points, points_cap from matches where match_no = ?;` |
| A match cannot go LIVE | Feeder match winner not decided | Complete the feeding match, or set both teams directly |

## Verified

The restore path was tested against a scratch artifact key: a chunk was
corrupted the same way the 2026-08-21 outage happened (same length, different
content), `restore_app_artifact()` was called, and the digest returned to its
original value. See the incident note in `DEPLOYMENTS.md`.
