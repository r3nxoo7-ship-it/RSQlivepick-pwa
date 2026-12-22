// Free ESPN scoreboard, used only to complete the Upcoming / Finished lists with
// competitions the main provider does not cover (one request per day, cached).
import type { MatchRow, MatchStatus } from '@/lib/match-types';

type Json = any;
const cache = new Map<string, { at: number; rows: MatchRow[] }>();

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
function leagueName(e: Json) {
  const note: string = e.competitions?.[0]?.altGameNote ?? '';
  if (note.trim()) return note.split(',')[0].trim();
  const slug: string = e.season?.slug ?? '';
  const name = slug.replace(/^\d{4}(-\d{2,4})?-/, '').replace(/-/g, ' ').trim();
  return name ? titleCase(name) : 'Other competition';
}

function status(c: Json): MatchStatus {
  const t = c.status?.type ?? {};
  const name: string = t.name ?? '';
  if (/POSTPONED/.test(name)) return 'postponed';
  if (/CANCEL|ABANDON|FORFEIT/.test(name)) return 'cancelled';
  if (t.state === 'in') return /HALFTIME/.test(name) ? 'ht' : 'live';
  if (t.state === 'post') return 'finished';
  return 'upcoming';
}

function toRow(e: Json): MatchRow | null {
  const c = e.competitions?.[0];
  if (!c) return null;
  const home = c.competitors?.find((x: Json) => x.homeAway === 'home');
  const away = c.competitors?.find((x: Json) => x.homeAway === 'away');
  if (!home || !away) return null;
  const st = status(c);
  const hs = Number(home.score), as = Number(away.score);
  return {
    id: Number(e.id),
    leagueId: 0,
    league: leagueName(e),
    country: c.venue?.address?.country ?? e.venue?.address?.country ?? '',
    kickoff: new Date(e.date).toISOString(),
    status: st,
    minute: null,
    period: '',
    home: home.team?.displayName ?? home.team?.name ?? '?',
    away: away.team?.displayName ?? away.team?.name ?? '?',
    score: st === 'upcoming' || st === 'postponed' || !Number.isFinite(hs) || !Number.isFinite(as) ? null : [hs, as],
    ht: null,
    stats: null,
    momentum: null,
    pressure: null,
    statsAt: null,
    odds: null,
    prediction: null,
    source: 'espn',
  };
}

async function espnDay(ymd: string): Promise<MatchRow[]> {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const ttl = ymd >= today ? 10 * 60_000 : 6 * 3600_000;
  const hit = cache.get(ymd);
  if (hit && Date.now() - hit.at < ttl) return hit.rows;
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${ymd}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const rows = ((data.events ?? []) as Json[]).map(toRow).filter((r): r is MatchRow => r !== null);
    cache.set(ymd, { at: Date.now(), rows });
    if (cache.size > 30) cache.delete(cache.keys().next().value as string);
    return rows;
  } catch {
    return hit?.rows ?? []; // ESPN is only a bonus source: never fail the request because of it
  }
}

const STOP = new Set(['fc', 'cf', 'sc', 'ac', 'afc', 'cd', 'ca', 'sd', 'ud', 'club', 'de', 'the', 'sv', 'fk', 'sk', 'if', 'bk', 'calcio', 'football', 'futbol', 'sporting']);
const tokens = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
const sameTeam = (a: string, b: string) => {
  const ta = tokens(a), tb = new Set(tokens(b));
  return ta.some((t) => tb.has(t)) || a.toLowerCase() === b.toLowerCase();
};

/** Adds ESPN fixtures that are not already in `rows` (same teams within 3 hours). */
import { isWomenMatch } from '@/lib/women';

export async function withEspnFixtures(rows: MatchRow[], from: string, to: string): Promise<MatchRow[]> {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, ''));
  const extra = (await Promise.all(days.slice(0, 4).map(espnDay))).flat();
  const seen = new Set<number>();
  const added = extra.filter((x) => {
    if (seen.has(x.id) || isWomenMatch(x)) return false;
    seen.add(x.id);
    const t = Date.parse(x.kickoff);
    return !rows.some((r) => Math.abs(Date.parse(r.kickoff) - t) < 3 * 3600_000 && (sameTeam(r.home, x.home) || sameTeam(r.away, x.away)));
  });
  return [...rows, ...added].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}
