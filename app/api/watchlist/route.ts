import { NextResponse } from 'next/server';
import { getWatchlistRaw } from '@/lib/server/bsd';
import { rankWatchlist } from '@/lib/watchlist';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

// "Watch next": upcoming matches most likely to bring goals, from the pre-match model,
// the odds and your own history per league. Cached for 15 minutes at the edge.
export async function GET() {
  try {
    const now = Date.now();
    const soon = (await getWatchlistRaw()).filter((w) => {
      const t = Date.parse(w.kickoff);
      return t > now - 5 * 60_000 && t < now + 30 * 3600_000;
    });
    const top = rankWatchlist(soon).slice(0, 8);
    // odds only for the best few, so the daily quota is barely touched
    const withOdds = await getWatchlistRaw(top.slice(0, 6).map((w) => w.id));
    const byId = new Map(withOdds.map((w) => [w.id, w]));
    const items = rankWatchlist(top.map((w) => byId.get(w.id) ?? w));
    return NextResponse.json(
      { items, updatedAt: now },
      { headers: { 'CDN-Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800' } }
    );
  } catch (error) {
    console.error('watchlist error', error);
    return NextResponse.json({ error: 'Watch list is not available right now.' }, { status: 502 });
  }
}
