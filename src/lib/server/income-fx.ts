// The USD/MXN rate for recurring income in USD.
//
// Live first (fetchUsdMxn: Yahoo MXN=X, else the rate implied by the BTC/ETH
// quotes, else the last good rate cached for a few minutes). Posting needs the
// live rate and skips the run without one (process-recurring). Projections
// would rather be roughly right than drop a salary, so they fall back to
// USD_MXN_FALLBACK (the same constant net worth uses) and say so in `source`.
import { fetchUsdMxn } from '@/lib/stock-prices'
import { incomeCurrency, type RecurringIncomeLike } from '@/lib/recurring-income'

export type IncomeFxSource = 'yahoo' | 'crypto' | 'fallback'
export interface IncomeFx { rate: number; source: IncomeFxSource }

export function projectionFallbackUsdMxn(): number {
  return Number(process.env.USD_MXN_FALLBACK) || 18.5
}

export function hasUsdIncome(rows: readonly RecurringIncomeLike[]): boolean {
  return rows.some(r => incomeCurrency(r) === 'USD')
}

/** The live rate, or null. Never a guess: this is what the processor posts at. */
export async function liveUsdMxn(): Promise<IncomeFx | null> {
  const live = await fetchUsdMxn().catch(() => null)
  return live && live.rate > 0 ? { rate: live.rate, source: live.source } : null
}

/** For projections and display: null when no row is in USD (no network call). */
export async function incomeUsdMxn(rows: readonly RecurringIncomeLike[]): Promise<IncomeFx | null> {
  if (!hasUsdIncome(rows)) return null
  return (await liveUsdMxn()) ?? { rate: projectionFallbackUsdMxn(), source: 'fallback' }
}
