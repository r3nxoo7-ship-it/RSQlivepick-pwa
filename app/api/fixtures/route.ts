import { NextRequest, NextResponse } from 'next/server';
import { getFixtures } from '@/lib/server/bsd';
import { withEspnFixtures } from '@/lib/server/espn';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// /api/fixtures?from=YYYY-MM-DD&to=YYYY-MM-DD  (UTC dates, max 3 days)
export async function GET(request: NextRequest) {
  const from = request.nextUrl.searchParams.get('from') ?? '';
  const to = request.nextUrl.searchParams.get('to') ?? from;
  if (!DATE.test(from) || !DATE.test(to) || to < from) {
    return NextResponse.json({ error: 'Invalid date range' }, { status: 400 });
  }
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 3) {
    return NextResponse.json({ error: 'Range too long' }, { status: 400 });
  }

  try {
    // ESPN fills in competitions the main provider lacks, and keeps the list alive if it is down
    const main = await getFixtures(from, to).catch((e) => { console.error('fixtures (main) error', e); return null; });
    const matches = await withEspnFixtures(main ?? [], from, to);
    if (!main && !matches.length) throw new Error('both sources failed');
    const today = new Date().toISOString().slice(0, 10);
    const ttl = from <= today && to >= today ? 120 : 1800;
    return NextResponse.json(
      { matches },
      { headers: { 'CDN-Cache-Control': `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}` } }
    );
  } catch (error) {
    console.error('fixtures error', error);
    return NextResponse.json({ error: 'Fixtures are not available right now.' }, { status: 502 });
  }
}
