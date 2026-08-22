# Deployment log

Production project: Supabase `sypbqpkvwzzvazcpjptu`, Vercel `bashers-tournament`
(`prj_OexirLcJOOBfWSkpxFrOnYr3UbwK`, team `manojchavalis-projects`).

- **App URL: https://bashers-tournament.vercel.app** — the one to open in a browser
- Edge Function URL: https://sypbqpkvwzzvazcpjptu.supabase.co/functions/v1/bashers-app
  — the origin, but **it does not render in a browser**; see 2026-08-21 below

Earlier revisions of this file named Vercel `bellingham-bashers-s2` at
`https://bellingham-bashers-s2.vercel.app`. That is the original owner's project
and is not in this account; the handoff docs still point at it.

## 2026-08-21 — PIN keyboard, and the Matches page duplication

### The PIN box only offered a numeric keypad

`#pin` shipped as `inputmode="numeric"`, so a phone offered digits only and the
new alphanumeric PINs could not be typed at all. Three more PIN fields had the
same problem, and their placeholders said "4–8 digit PIN" while the backend
rule is `[A-Z0-9]{4,12}`: `#accessPin`, `#myNewPin` and the per-captain
`data-resetpin`. All four are now `inputmode="text"` with
`autocapitalize="characters"` and corrected placeholders. The six genuinely
numeric fields (match no, points, cap, season no) were left alone.

The Game Center login was never affected — its `#gcPin` already had
`inputmode="text"` and validates `/^[A-Za-z0-9]{4,12}$/` — so it was the
working way in while this was broken.

### The Matches page showed everything twice

Same root cause as the card styling: **the v40 patch introduces classes and
never gives them CSS.**

- `.matchSubHiddenV40` is toggled by `setMatchTabV40()` to switch between the
  "Match Schedule" and "Road to Final" sub-tabs, but **had no rule at all**, so
  both panels rendered at once — 29 match cards stacked on one page — and the
  tab buttons looked dead.
- The same patch builds a replacement bracket (`#roadMapV40`) and leaves the
  artifact's original `#bracket` beside it, so the playoff rounds were listed
  twice and `#bracket` repeated all 14 matches already shown above.
- The sub-tab buttons had no layout either, so the label ran straight into its
  caption: "Match ScheduleCourts, times & officials", with no selected state.

Three rules fix all of it: hide the inactive panel, retire the superseded
`#bracket`, and lay the buttons out with a visible `.on` state.

Verified on the deployed bytes, visibility-aware rather than by counting DOM
nodes: Schedule shows 15 cards, no bracket, no repeated headings; Road shows
the 4 playoff stages and no match cards.

### A corrupted chunk, caught by staging

The first attempt at the PIN deploy failed its staging digest: same length,
different content, isolated to part 1. Re-sending that part reproduced the
identical wrong bytes, so the fault was in reproducing a 5,200-character blob
whose prefix and suffix match, not in the transfer.

Binary-searching with `md5(substr(payload,...))` narrowed it to a single
65-character window at offset 3510, which `overlay()` patched in place. **The
live key was never touched.** Worth repeating for any future deploy: stage,
compare per-part md5, and repair with `overlay()` rather than re-sending a
whole chunk.

- live digest after the PIN fix `9f72b99ea3f851200aa8b11906dbe0a6`
- live digest after the duplication fix `eb3415219df9c6bafdcbf159232be2a3` (5 parts, 23528 chars)
- backup still `3bb8e9f7876fb270b1fabdab50e5e31b`, now several changes behind

## 2026-08-21 — schedule moved to a 1 PM start; login PIN prefill removed

### Schedule

Match times are real data in `matches.scheduled_at`, not hardcoded — but nothing
in the admin console can edit them (no `scheduledAt` field anywhere in the UI),
which is why they behave as if they were. Shifted every Season 3 match by
`+1 hour` so the day starts at 1 PM, preserving the 40-minute cadence and the
longer gap before playoffs:

| Pacific | Court 1 | Court 2 |
| --- | --- | --- |
| 1:00 PM | M1 | M2 |
| 1:40 PM | M3 | M4 |
| 2:20 PM | M5 | M6 |
| 3:00 PM | M7 | M8 |
| 3:40 PM | M9 | M10 |
| 4:30 PM | M11 Qualifier | M12 Eliminator |
| 5:10 PM | M13 Playoff | |
| 5:50 PM | M14 Final | |

`timeOnly()` renders with `toLocaleTimeString` and **no** `timeZone` option, so
every viewer sees their own local time. M13/M14 store as Aug 23 UTC and still
display as Saturday evening in Pacific. Verified by rendering the live page in
Chromium with `timezoneId: 'America/Los_Angeles'`, which showed M1 at 1:00 PM.

**Adding a time editor to the admin console is still open work.** It needs
`match-admin` to accept `scheduledAt`, so it is an Edge Function change, not an
artifact one.

### Login PIN prefill

The login box used to type a PIN in for you: tapping a role set
`$('#pin').value` to a per-role default, so anyone who opened the public URL and
tapped a role was handed working credentials. Now cleared and focused instead.

All role PINs were rotated at the same time. **The values and the scheme they
follow are deliberately not recorded in this repo, which is public.** They live
with the organiser. `admin_codes` stores only SHA-256 hashes, and each PIN was
checked to resolve to exactly one active login — a collision would make
`maybeSingle()` error and lock everyone out.

Changing an admin PIN trips `private.guard_admin_access_changes()`. The
sanctioned way through is its own escape hatch, set transaction-locally:

```sql
perform set_config('bashers.allow_admin_security_change', 'on', true);
-- the one update
perform set_config('bashers.allow_admin_security_change', 'off', true);
```

- new live artifact digest `976834f8f9be4b3d3a851755bea0a6e4` (5 parts, 22608 chars)
- backup still at `3bb8e9f7876fb270b1fabdab50e5e31b`, which now predates both
  the Matches restyle and this change

## 2026-08-21 — admin delete access for teams, matches, seasons, access codes

`Remove` failed the same way the roster one did everywhere else in the admin
console, because `guard_live_core_delete()` blanket-blocked every core row
belonging to the active season. The Edge Functions already gate these on
`role='admin'` and already carry the sensible checks (`deleteTeam` refuses a team
used in a match; `deleteSeason` refuses the active season or one with a live
match), so the database was refusing operations the app had already authorised.

The guard now defers to the schema and the app, keeping only three interlocks.
Each blocks one action that cannot be undone during a tournament — none of them
limits admin power in normal use:

| Interlock | Why |
| --- | --- |
| the **active** season | cascades to every team **and player** in it |
| a **LIVE** match | cascades to its events, sets and audit log — the running score |
| the **last** active admin login | locks everybody out of the console, with no way back through the UI |

The schema's own `ON DELETE RESTRICT` rules still protect signed waivers,
contacts and player cards, so an admin cannot destroy signed evidence by
deleting a team or a season either.

Note there is currently **one** active admin login ("Bashers Admin"), so that
last interlock is doing real work rather than being theoretical.

### Verified

Every case ran inside a transaction that always rolls back, so nothing could
persist even where a delete succeeded:

- scheduled match — deleted; **LIVE** match — refused by name
- archived season — deleted; **active** season — refused by name
- team with waiver-signed players — refused, evidence kept
- **last** admin — refused; waiver-signed player — still refused

Afterwards: 3 seasons, 15 matches, 7 access codes, 9 signatures — all unchanged.

### To re-lock before or during the event

Set the `seasons`, `teams` and `matches` branches back to `v_protected := true`,
or re-apply `20260821_roster_player_delete.sql`, which keeps only the roster fix.

## 2026-08-21 — Matches page was unstyled, not just tight

The schedule cards were reported as "close to each other and not user
friendly". The gap was only part of it. The patch chain introduces `.vsCard`
and its children but never gives them base styles, so the cards had **no
padding, no border, no radius**, and `.vsTop` had **no gap**:

- "Court 1" and "7:00 PM" rendered touching, reading as `Court 17:00 PM`
- text ran to the card edges
- `.vsTeams` carried `grid-template-columns` and `gap` but **no `display:grid`**,
  so the two teams and the "VS" stacked full-width instead of facing each
  other, tripling every card's height

Fixed by adding the missing base styles to `app/bashers-app.html`, all scoped
to `#matchesList` so nothing else that reuses those class names is touched.
Only `#matchesList{gap}` needed `!important` (the chain sets `gap:11px!important`,
so `body #matchesList` wins on specificity); everything else sets properties no
patch defines, so plain rules apply despite the artifact loading first.

**No Edge Function redeploy** — the fix ships in the artifact, which is why it
was done in CSS rather than by editing the patch chain (`bashers-app` is 1.7MB,
almost all embedded images).

### How it was verified

The repo had no way to see the shipped page, so this change was made against
the real one. `build/production.html` is what the live URL actually serves;
Chromium renders it with the network stubbed from real Season 3 data, which is
how the missing `display:grid` was found rather than guessed at.

Before deploying, the repo artifact was proven to match what was deployed: its
entire 16,379-char `<style>` block appears verbatim in the live page and every
feature marker matches by count. The digests differ only because gzip output is
not identical across zlib builds — the compressed length is byte-identical.

### How it was deployed

Written to `bashers_revised_gzip_b64_staging` first, digest checked there, then
promoted with an in-database copy, so a corrupted paste could never reach the
live key. That is the failure mode that caused the 17:43 outage.

- new live digest `1df16bef7368719ce71a0e95d98445ca` (5 parts, 22636 chars)
- backup left at `3bb8e9f7876fb270b1fabdab50e5e31b`, i.e. the **pre-change**
  version, so `select * from restore_app_artifact();` rolls this back. Do not
  re-bless the backup until the page has been seen on a real device.

## 2026-08-21 — the app URL now renders

`https://bashers-tournament.vercel.app` returned `404 NOT_FOUND` on every
request: the repo had no page and no `vercel.json`, so the builds that pushes
triggered were deploying nothing. Adding a rewrite to the Edge Function fixed
the 404 but produced a page that showed its own source as text.

**Supabase does not let an Edge Function serve renderable HTML.** Its gateway
overrides whatever the function sets and returns:

```
content-type: text/plain
x-content-type-options: nosniff
content-security-policy: default-src 'none'; sandbox
```

`bashers-app` sets `text/html; charset=utf-8`; the gateway replaces it. Confirmed
against the origin directly with a throwaway probe function rather than inferred:
`server: cloudflare`, the function's own `X-Bashers-App` header present, and
`content-type` already `text/plain` before Vercel saw it.

This means the Edge Function URL **has never been able to render the app in a
browser**, independent of Vercel, and a `vercel.json` rewrite inherits the
problem because it proxies those headers verbatim.

`api/app.js` is the fix: it fetches the function and re-emits the body under its
own `text/html`, deliberately not copying the upstream `content-type`, `nosniff`
or CSP. `vercel.json` rewrites every path to it.

Production now answers with `content-type: text/html; charset=utf-8`, no
`nosniff` and no `sandbox` CSP, and a complete document ending in `</html>`.

**Check the headers, not the status code.** The broken version also returned
`200` with correct HTML in the body; the status and the markup were identical
and only the `content-type` differed. That is exactly how it got reported as
working the first time.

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

## 2026-08-21 — roster Remove could never delete anybody

`Remove` in the roster editor called `tournament-admin/deletePlayer`, which runs
a plain `delete from players`. That delete was blocked for **every one of the 33
players**, so the button had never worked for this season.

Two separate things blocked it, and the first hid the second:

| Blocker | Effect |
| --- | --- |
| `private.guard_live_core_delete()` (BEFORE DELETE on `players`) | Raised 42501 for any player attached to the **active season** — i.e. all of them. The raw text `Live-data protection blocked this deletion` was surfaced in a toast. |
| `ON DELETE RESTRICT` from `player_waiver_signatures`, `player_contacts`, `player_profiles` | Would still have failed for the 9 players who have signed a waiver, even with the guard lifted. |

Reproduced on a scratch player before anything was changed, rather than inferred
from the code.

### What changed

Only the `players` branch of `private.guard_live_core_delete()`. It protected the
whole roster in order to protect the few records that actually matter; it now
protects exactly those and lets everything else through, which is the schema's
own declaration — `RESTRICT` means the row must survive, while `match_events`
(`SET NULL`) and lineups/status/votes (`CASCADE`) are dependants the schema
already marks as safe to clean up. A waiver-signed player is refused by name with
a message pointing at the "Active member" checkbox. The `admin_codes`, `seasons`,
`teams` and `matches` branches are byte-for-byte unchanged.

**No Edge Function was redeployed and the UI artifact was not rebuilt.**
`deletePlayer` already ran the right statement; the database was refusing it. The
artifact digest is still `3bb8e9f7876fb270b1fabdab50e5e31b`. This was deliberate:
Edge Functions cannot be invoked from the sandbox that made this change
(`*.supabase.co` is 403 at the egress proxy), so the fix was put where it could
be tested end-to-end instead of where it could only be hoped at.

### Remove vs Active member

These stayed distinct, and that drove the design. The Edge Function's v46 patch
injects an "Active member" checkbox beside each Remove button. Remove takes a
player off the roster; Active member keeps them on it while marking them
unavailable. Making Remove a soft delete would have collapsed the two, and doing
that *plus* filtering `load()` on `active` would have made unchecking the box
hide a player with no way back.

### Verified

Every probe ran inside a transaction that always rolls back, so nothing could
persist even if a guard let a delete through:

- plain roster player — deleted (the fix)
- waiver-signed player — refused by name, player and signature both kept
- active season, active-season team, active-season match, admin code — all still blocked
- guard re-arms: a bare delete is blocked again immediately afterwards

Counts after the work are unchanged: 33 players, 9 waiver signatures, 5 teams,
15 matches, 3 seasons, 7 admin codes.

### Rejected: a service_role-only RPC

An earlier revision added `public.delete_roster_player()`, a `SECURITY DEFINER`
door through the blanket guard. It worked, but it left the guard wrong and added
a second way to delete a player, and `SECURITY DEFINER` in `public` is what the
two existing `anon_security_definer_function_executable` advisories are already
complaining about. It was dropped in the same migration that fixed the guard.

## Source mirroring

`supabase/functions/bashers-app/index.ts` and `supabase/functions/scorer-live/index.ts`
match what is deployed. `supabase/functions/match-admin/` currently holds only
`set_format_patch.ts`, the reference copy of the validation added in v8; the full
v8 `index.ts` has not been mirrored back into the repo yet. Retrieve it with the
Supabase MCP `get_edge_function` tool (or `supabase functions download match-admin`)
before making further changes to that function.

`supabase/functions/tournament-admin/` is likewise absent. That function owns
login, roster edits, teams, seasons and access codes, so it is the worst one to
re-create from memory; retrieve it the same way. It was read in full during the
2026-08-21 roster-delete work and deliberately **not** committed, because a
hand-transcribed copy that cannot be diffed against the deployed source is worse
than no copy — someone would eventually deploy it.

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
