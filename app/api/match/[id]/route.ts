import { NextRequest, NextResponse } from 'next/server';
import { getMatchDetail } from '@/lib/server/bsd';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  if (!/^\d{1,9}$/.test(params.id)) {
    return NextResponse.json({ error: 'Invalid match id' }, { status: 400 });
  }
  try {
    const detail = await getMatchDetail(Number(params.id));
    const ttl = detail.match.status === 'live' || detail.match.status === 'ht' ? 30 : 600;
    return NextResponse.json(detail, {
      headers: { 'CDN-Cache-Control': `public, s-maxage=${ttl}, stale-while-revalidate=${ttl}` },
    });
  } catch (error) {
    console.error('match detail error', error);
    return NextResponse.json({ error: 'Match details are not available.' }, { status: 502 });
  }
}
