# Bellingham Bashers S2 — Developer Handoff

## Production Stack

### GitHub
Repository: `kishore583583/-Repository-name-bellingham-bashers-s2`
Visibility: Private
Default branch: `main`

### Vercel
Project: `bellingham-bashers-s2`
Project ID: `prj_CYruRlxFeaKZKxFjPn5N9wzhgKpv`
Team ID: `team_ucIapL5XHNPPNqGkKCvOXhh3`
Production URL: `https://bellingham-bashers-s2.vercel.app`

### Supabase
Project ref: `sypbqpkvwzzvazcpjptu`
Organization ID: `hydcyevqzhgewiqyowdu`
Region: `us-east-2`
Project URL: `https://sypbqpkvwzzvazcpjptu.supabase.co`
Database host: `db.sypbqpkvwzzvazcpjptu.supabase.co`

## Active Edge Functions observed
- `bashers-app` — v60
- `game-center` — v9
- `tournament-admin` — v12
- `tournament-score` — v1
- `bashers-access` — v2
- `roster-position` — v2
- `match-admin` — v7
- `scorer-live` — v4
- `support-board` — v2
- `bashers-revised-app` — v2
- `tournament-ops` — v1
- `youtube-live-lab` — v10
- `waiver-center` — v6

Primary production UI: `bashers-app`.

Do not modify `youtube-live-lab` when working on production S2 unless explicitly requested.

## Authentication note
Several deployed Edge Functions currently have `verify_jwt=false`.
Do not blindly switch this to `true`; first inspect the current Admin/Captain/Scorer/public authentication flow and test compatibility.

## Core requirements that must not disappear

### Roles
- Admin: highest-level role, full control, can score matches.
- Captain: default PIN `0000`; can change PIN; Admin can manage captain PINs.
- Scorer: PIN `2222`; must see scoring controls.
- Public: read-only.

### Admin
Preserve:
- season configuration
- teams
- rosters
- captain/scorer access
- matches
- courts
- schedules
- byes
- overrides
- league/tournament setup
- live court assignment
- Admin scoring

### Matches
Preserve:
- functional Matches page
- Admin scoring
- Scorer scoring
- court assignment
- byes/overrides
- tournament progression/finals flow
- interactive navigation
- no blank/static UI

An experimental bracket UI previously caused regression risk. Stabilize Matches before any new bracket redesign.

### Teams / Rosters
Do not regress:
- team carousel
- Admin tint/color picker
- Captain/Admin roster editing
- player roles where used
- jersey-style team icons
- existing logos/assets
- existing roster/member data

## Source-of-truth model
GitHub should become the source of truth.

Recommended flow:
`GitHub -> reviewed/versioned source -> Supabase backend/functions -> Vercel deployment`

## Release strategy
- `main` = production-approved code
- feature/fix branches for changes
- Pull Requests for significant work
- tag every production release

Examples:
- `v2.0.0`
- `v2.1.0`
- `v2.1.1-matches-fix`

## Secrets policy
Never commit:
- GitHub PAT
- Vercel token
- Supabase personal access token
- Supabase `service_role` key
- database password
- OAuth/API private secrets

Give the developer access through their own GitHub/Vercel/Supabase account membership.

## Safe client values
Supabase URL:
`https://sypbqpkvwzzvazcpjptu.supabase.co`

Publishable key:
`sb_publishable_W1oJ9jMnblWmCrsZhKp0OQ_LNjdcYtH`
