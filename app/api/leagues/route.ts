import { NextResponse } from 'next/server';
import { getLeagues } from '@/lib/server/bsd';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

// League list for the filter editor (changes rarely, so cache it for a day).
export async function GET() {
  try {
    const leagues = await getLeagues();
    if (!leagues.length) throw new Error('empty');
    return NextResponse.json(
      { leagues },
      { headers: { 'CDN-Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=172800' } }
    );
  } catch {
    return NextResponse.json({ error: 'Leagues are not available right now.' }, { status: 502 });
  }
}
