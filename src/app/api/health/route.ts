// GET /api/health: liveness check.

import 'server-only'

import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

/** Liveness check for the host; never cached. */
export function GET(): NextResponse {
  return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } })
}
