# Architecture

```text
Developer / Codex
      |
      v
Private GitHub repository
(source of truth, commits, branches, PRs, tags)
      |
      +----------------------+
      |                      |
      v                      v
Supabase                 Vercel
DB / Edge Functions      Public deployment
Auth / Storage           Preview / Production
      |
      v
Bellingham Bashers S2
```

## Identifiers

GitHub:
`kishore583583/-Repository-name-bellingham-bashers-s2`

Vercel:
- project: `bellingham-bashers-s2`
- project ID: `prj_CYruRlxFeaKZKxFjPn5N9wzhgKpv`
- team ID: `team_ucIapL5XHNPPNqGkKCvOXhh3`

Supabase:
- project ref: `sypbqpkvwzzvazcpjptu`
- org ID: `hydcyevqzhgewiqyowdu`

Primary Edge Function:
`bashers-app`
