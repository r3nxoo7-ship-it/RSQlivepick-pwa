# Notes for Claude sessions

**Start here:** if `.private/HANDOFF.md` exists (git-ignored, on the owner's PC), read it first. It holds the project's current state, decisions and open items.

## Project
Live soccer in-play info PWA: Next.js 14 App Router, React 18, Tailwind, Supabase, data from Bzzoiro (sports.bzzoiro.com API v2), alerts to Telegram. It must stay free: Vercel Hobby + Supabase Free; the scanner `/api/cron/scan` is called by an external cron (Vercel Hobby cron is daily only).

## Rules
- This repository is public. Never commit secrets (`.env*`, `.vscode/mcp.json`, `.claude/settings.local.json`) or personal data (`backups/`, `.private/`).
- Every API route that reads the database needs `export const fetchCache = 'default-no-store'`; Next's fetch cache otherwise serves stale rows across deployments.
- Keep API responses CDN-cached and pages static; watch the provider's daily quota before adding upstream calls.
- Filters: `lib/filters/engine.ts` evaluates them, `lib/filters/normalize.ts` cleans and describes them. Judging of picks is in `lib/judge.ts` and `lib/confidence.ts`; odds value in `lib/value-bet.ts`.
- CI builds with placeholder Supabase env; it must pass with `npm run build` and `npm run lint`.
- Commit messages explain why; end them with the Co-Authored-By line given by the harness.
