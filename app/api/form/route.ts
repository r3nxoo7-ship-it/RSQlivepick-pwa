import { NextRequest, NextResponse } from 'next/server';
import { getTeamForm } from '@/lib/server/bsd';

export const dynamic = 'force-dynamic';

// /api/form?home=ID&away=ID -> last-10 form of both teams (2 requests, cached 6 h on the CDN)
export async function GET(request: NextRequest) {
  const id = (k: string) => {
    const v = request.nextUrl.searchParams.get(k) ?? '';
    return /^\d{1,9}$/.test(v) ? Number(v) : null;
  };
  const home = id('home'), away = id('away');
  if (!home || !away) return NextResponse.json({ error: 'home and away team ids are required' }, { status: 400 });
  const [h, a] = await Promise.all([getTeamForm(home), getTeamForm(away)]);
  return NextResponse.json({ home: h, away: a }, {
    headers: { 'CDN-Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=3600' },
  });
}
