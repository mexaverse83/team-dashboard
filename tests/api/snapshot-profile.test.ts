// @vitest-environment node
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { POST } from '@/app/api/finance/net-worth/route'

const io = vi.hoisted(() => ({
  reads: [] as string[],
  quotes: [] as string[],
  concurrent: false,
  pending: 0,
  async quote(source: string) {
    io.quotes.push(source)
    io.pending++
    if (io.pending > 1) io.concurrent = true
    await new Promise(resolve => setTimeout(resolve, 25))
    io.pending--
  },
}))
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: async () => ({ ok: true, method: 'user' }) }))
vi.mock('@/lib/automation/runs', () => ({ triggerFromAuth: () => 'user', recordRun: async () => {} }))
vi.mock('@/lib/crypto-prices', () => ({
  impliedUsdMxn: () => 19,
  fetchCryptoPrices: async () => {
    await io.quote('crypto')
    return { BTC: { usd: 100000, mxn: 1900000 } }
  },
}))
vi.mock('@/lib/server/stocks', () => ({
  loadStockInputs: async (_: unknown, rows: unknown[]) => {
    await io.quote('stocks')
    return { rows, quotes: { XYZ: { mxn: 100 } }, usdMxn: 19 }
  },
}))
vi.mock('@/lib/supabase-admin', () => ({
  withDegradedHeader: (response: Response) => response,
  getAdminClient: () => ({
    from(table: string) {
      io.reads.push(table)
      const fixtures: Record<string, unknown[]> = {
        finance_crypto_holdings: [{ symbol: 'BTC', quantity: 1 }],
        finance_stock_holdings: [{ ticker: 'XYZ', shares: 2, asset_type: 'stock' }],
        finance_real_estate: [{ name: 'WEST', current_value: 11000000 }],
        finance_real_estate_targets: [{ target_amount: 10000000, delivery_date: '2027-12-01',
          amount_paid: 1000000, updated_at: '2026-10-01' }],
        finance_transactions: [
          { transaction_date: '2026-10-01', amount_mxn: 3000 },
          { transaction_date: '2026-10-02', amount_mxn: 10000 },
        ],
      }
      const result = { data: fixtures[table] ?? [], error: null }
      return new Proxy(Promise.resolve(result), {
        get(p, key, self) {
          return key === 'then' ? p.then.bind(p) : () => self
        },
      })
    },
  }),
}))
it('values stocks, crypto and WEST equity in a single snapshot', async () => {
  const samples = []
  for (let i = 0; i < (process.env.PROFILE_SNAPSHOT ? 11 : 1); i++) {
    io.reads.length = io.quotes.length = 0
    const start = performance.now()
    const response = await POST(new NextRequest('http://localhost/api/finance/net-worth', { method: 'POST' }))
    const data = await response.json()
    samples.push(performance.now() - start)
    expect(data.breakdown).toMatchObject({ crypto: 1900000, stocks: 200, real_estate: 2010000 })
  }
  if (!process.env.PROFILE_SNAPSHOT) {
    expect(io.quotes.sort()).toEqual(['crypto', 'stocks'])
    expect(io.concurrent).toBe(true)
    expect(io.reads.filter(t => t === 'finance_transactions')).toHaveLength(1)
  } else console.log({ median: samples.sort((a, b) => a - b)[5], calls: io.reads.length, quotes: io.quotes })
})
