// ============================================
// ESPN SYNC API ROUTE
// ============================================
// POST /api/espn/sync
// Protected server-side sync endpoint; browser clients must not call it.

import { NextRequest, NextResponse } from 'next/server';
import * as espnSync from '@/lib/espn-sync';

// database reads must never come from Next's fetch cache (it outlives deployments)
export const fetchCache = 'default-no-store';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * POST /api/espn/sync
 * Sync ESPN data to Supabase. Requires CRON_SECRET authorization.
 */
export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[API] CRON_SECRET is not configured for ESPN sync');
    return NextResponse.json({ error: 'Sync is not configured' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    console.log('📨 [API] ESPN sync endpoint called');

    // Main sync: today's matches (happens every call)
    const matchResult = await espnSync.syncAllMatches();

    // Occasional sync: teams (approx 10% of calls)
    let teamResult = { count: 0, duration: 0 };
    if (Math.random() < 0.1) {
      teamResult = await espnSync.syncAllTeams();
    }

    // Occasional sync: upcoming 7 days (~10% of calls = ~every 5 min with 30s scanner)
    // Higher frequency ensures new leagues appear quickly in the schedule
    let upcomingResult = { count: 0, duration: 0 };
    if (Math.random() < 0.1) {
      upcomingResult = await espnSync.syncUpcomingDays(7);
    }

    // Occasional sync: past 14 days for team form history (~2% of calls)
    let recentResult = { count: 0, duration: 0 };
    if (Math.random() < 0.02) {
      recentResult = await espnSync.syncRecentDays(14);
    }

    return NextResponse.json({
      success: true,
      matches: {
        synced: matchResult.count,
        duration_ms: matchResult.duration,
      },
      teams: {
        synced: teamResult.count,
        duration_ms: teamResult.duration,
      },
      upcoming: {
        synced: upcomingResult.count,
        duration_ms: upcomingResult.duration,
      },
      recent: {
        synced: recentResult.count,
        duration_ms: recentResult.duration,
      },
      timestamp: new Date().toISOString(),
    }, {
      headers: {
        'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0',
      }
    });
  } catch (error) {
    console.error('❌ [API] Sync error:', error);
    return NextResponse.json(
      { 
        success: false,
        error: 'Sync failed', 
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

/**
 * GET /api/espn/sync
 * Health check endpoint
 */
export async function GET(request: NextRequest) {
  return NextResponse.json({
    status: 'ok',
    message: 'ESPN sync endpoint. POST to trigger sync.',
    lastSync: new Date().toISOString(),
  });
}
