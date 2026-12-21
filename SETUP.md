# R$Q — how it runs (free tier)

| Part | Free limit | How the app stays under it |
|---|---|---|
| Vercel (Hobby) | monthly CPU / memory allowance | Pages are static. `/api/live`, `/api/fixtures`, `/api/match/[id]` are cached by the Vercel CDN, so all visitors share one function run every 20–60 s. Nothing scans from the browser. |
| Bzzoiro Sports Data | 7,500 requests / day | Server-side cache; stats refresh adapts to the quota left. |
| Supabase (Free) | pauses after 7 idle days | The scanner reads the filters on every run. |
| Scanner schedule | Vercel Hobby cron = once a day | cron-job.org (free) calls `/api/cron/scan` every 2 minutes. |

## Environment variables (Vercel → Settings → Environment Variables)

- `BZZOIRO_API_TOKEN`: from sports.bzzoiro.com
- `CRON_SECRET`: long random string, also used in the cron-job.org header
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `TELEGRAM_BOT_TOKEN`
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (browser push)

Never commit `.env*` files or `.vscode/mcp.json`.

## Scanner (cron-job.org)

- URL: `https://rsqprediction.vercel.app/api/cron/scan`
- Every 2 minutes
- Header: `Authorization: Bearer <CRON_SECRET>`

Each run:

1. Checks every active filter against the live matches.
2. Saves new picks in `triggered_matches` (`match_status = 'LIVE'`), one per user + filter + match.
3. Sends Telegram alerts for filters with Telegram on.
4. Settles finished matches: stores the full-time and half-time scores and sets `match_status = 'finished'`.

Add `?dry=1` to see what would fire without sending or saving anything.

## Data notes

- Bzzoiro: 119 competitions; live score, minute, corners, shots, xG, possession, cards, big chances, momentum.
- "Dangerous attacks" = final-third entries (the provider has no dangerous-attacks figure).
- Picks saved before December 2026 use ESPN match ids; the scanner settles those by date and team names.

## Database scripts

SQL setup scripts are in `supabase/sql/`; migrations are in `supabase/migrations/`.
