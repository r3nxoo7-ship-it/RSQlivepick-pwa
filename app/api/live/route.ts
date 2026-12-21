import { NextResponse } from 'next/server';
import { getLiveSnapshot } from '@/lib/server/bsd';

// Public, CDN-cached live board. Football scores are not secret, and caching at the
// edge means every visitor in a region shares one function run per ~20 seconds.
export const dynamic = 'force-dynamic';
export const maxDuration = 25;

export async function GET() {
  try {
    const snapshot = await getLiveSnapshot();
    const ttl = snapshot.matches.length > 0 ? 20 : 60;
    return NextResponse.json(snapshot, {
      headers: {
        'Cache-Control': `public, max-age=0, must-revalidate`,
        'CDN-Cache-Control': `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 3}`,
      },
    });
  } catch (error) {
    console.error('live error', error);
    const cause = error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 120) : 'unknown';
    return NextResponse.json(
      { error: 'Live data is not available right now.', cause },
      { status: 502, headers: { 'CDN-Cache-Control': 'public, s-maxage=10' } }
    );
  }
}
