# START HERE — New Developer Instructions

## 1. Get access using your own accounts

### GitHub
Private repo:
`kishore583583/-Repository-name-bellingham-bashers-s2`

Recommended permission for full handoff: Admin.

### Vercel
Project: `bellingham-bashers-s2`

You should be able to:
- view deployments
- deploy Preview
- deploy Production
- inspect logs
- manage settings/environment variables
- roll back

### Supabase
Project ref:
`sypbqpkvwzzvazcpjptu`

You should be able to:
- inspect database/schema
- run SQL
- manage migrations
- inspect/deploy Edge Functions
- inspect logs
- manage Auth/Storage/project settings as needed

Never use the owner's password or personal token.

## 2. Clone the repository

```bash
git clone https://github.com/kishore583583/-Repository-name-bellingham-bashers-s2.git
cd -Repository-name-bellingham-bashers-s2
git status
git remote -v
```

## 3. Install/login to tools if needed

Vercel:
```bash
npm install -g vercel
vercel login
```

Supabase:
Install the Supabase CLI for your OS, then:
```bash
supabase login
```

GitHub CLI is optional but useful.

## 4. Link Vercel

From the repo directory:
```bash
vercel link
```

Choose the existing project:
`bellingham-bashers-s2`

Expected project ID:
`prj_CYruRlxFeaKZKxFjPn5N9wzhgKpv`

Do not create a duplicate production project.

## 5. Link Supabase

Project ref:
`sypbqpkvwzzvazcpjptu`

When the local Supabase project structure is present:
```bash
supabase link --project-ref sypbqpkvwzzvazcpjptu
```

Do not create a duplicate production Supabase project.

## 6. Environment setup

Copy:
```bash
cp .env.example .env.local
```

Never commit `.env.local`.

Private secrets must stay in Vercel/Supabase secret management or the developer's own credentials.

## 7. Before making changes

Create a branch:
```bash
git checkout -b fix/matches-page
```

or:
```bash
git checkout -b feature/<name>
```

Before touching production:
1. capture current production source in Git
2. make one logical change at a time
3. test affected role flows
4. use a PR for significant work
5. deploy Preview first when practical
6. deploy Production only after verification
7. tag the exact production commit

## 8. Critical Matches regression checklist

Before any Matches deployment verify:
- Matches opens
- navigation works
- Admin can score
- Scorer PIN `2222` exposes scoring
- Captain/Public permissions remain correct
- court assignment works
- bye/override behavior works
- Admin season configuration still exists
- Teams/Rosters are unchanged
- no blank/static screen
- roster carousel unaffected

Do not bundle a Matches repair with unrelated redesigns.

## 9. Supabase Edge Functions

Primary production UI function:
`bashers-app`

Observed handoff version:
`v60`

Before redeploying a function:
1. retrieve the exact current source
2. commit it to Git
3. preserve authentication behavior
4. inspect `verify_jwt`
5. test
6. deploy only the intended function
7. record the resulting function version

Do not reconstruct deployed code from memory if the exact source is recoverable.

## 10. Vercel deployment

Preview:
```bash
vercel
```

Production:
```bash
vercel --prod
```

Production URL:
`https://bellingham-bashers-s2.vercel.app`

## 11. Release tagging

After a verified production release:
```bash
git checkout main
git pull
git tag -a v2.x.x -m "Release description"
git push origin v2.x.x
```

Maintain `CHANGELOG.md`.

## 12. Rollback

If production breaks:
1. stop adding new changes
2. identify last known-good tag
3. compare current vs last good
4. restore only the regression if possible
5. redeploy
6. verify
7. document the rollback

## 13. Instructions for Codex / another AI developer

Tell it:
- GitHub is the source of truth.
- Read `DEVELOPER_HANDOFF.md` first.
- Preserve all existing roles/features.
- Prefer surgical changes.
- Use branches/PRs.
- Never commit secrets.
- Do not touch `youtube-live-lab` when asked to modify production S2.
