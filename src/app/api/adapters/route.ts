// GET /api/adapters: the input types a client can offer.

import 'server-only'

import { NextResponse } from 'next/server'

import { listAdapters } from '@/lib/core/adapterRegistry'

export const runtime = 'nodejs'

/** Lists the registered adapters for the form; the list is static, so it may be cached for five minutes. */
export function GET(): NextResponse {
  return NextResponse.json({ adapters: listAdapters() }, { headers: { 'Cache-Control': 'public, max-age=300' } })
}
