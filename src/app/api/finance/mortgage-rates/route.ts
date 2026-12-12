import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { mexicoCityToday } from '@/lib/dates'
import { archivedRates, banxicoTable, readMortgageRates } from '@/lib/mortgage-rates'

export async function GET(req: NextRequest) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  let rates = archivedRates
  try {
    // Public series only. Never forward any user information or request headers.
    const response = await fetch(banxicoTable, { next: { revalidate: 43200 }, signal: AbortSignal.timeout(6000) })
    if (response.ok) rates = readMortgageRates(await response.text(), mexicoCityToday()) ?? archivedRates
  } catch {
    /* The response identifies the historical fallback explicitly. */
  }
  return NextResponse.json(rates, { headers: { 'Cache-Control': 'private, no-store' } })
}
