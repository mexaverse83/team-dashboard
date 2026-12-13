// @vitest-environment node
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeSupabase } from '../lib/summary/fake-supabase'

const benchmark = process.env.BENCH_AUDIT === '1'
// Keep the simulated provider in flight while in-memory DB reads settle.
const wait = () => new Promise<void>(resolve => benchmark ? setTimeout(resolve, 20) : setImmediate(resolve))
const tables = {
  finance_real_estate_targets: [{ is_active: true, target_amount: 10_000_000, delivery_date: '2027-12-31' }],
  finance_real_estate: [{ name: 'WEST', property_type: 'pre_sale', current_value: 12000000 }],
  finance_crypto_holdings: [{ symbol: 'BTC', quantity: 2, avg_cost_basis_usd: 200 }],
  finance_stock_holdings: [{ id: 'x', ticker: 'NVDA', shares: 2, currency: 'USD', asset_type: 'stock' }],
  finance_income_sources: [{ name: 'Salary', frequency: 'monthly', amount: 65000, is_active: true }],
  finance_debts: [{ is_active: true, balance: 95000, minimum_payment: 6500 }],
}
let client = fakeSupabase(tables)
const stockQuotes = vi.fn(async () => {
  await wait()
  return { quotes: {}, usdMxn: 19, usdMxnSource: 'yahoo' }
})
const provider = vi.fn(async () => {
  await wait()
  return Response.json({ bitcoin: { usd: 100, mxn: 1900 } })
})
const auth = vi.fn()
vi.mock('@/lib/stock-prices', () => ({ fetchStockQuotes: stockQuotes }))
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: auth }))
vi.mock('@/lib/supabase-admin', () => ({
  ConfigError: class ConfigError extends Error {},
  getAdminClientInfo: () => ({ client, degraded: false }),
  withDegradedHeader: (response: Response) => response,
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'))
  vi.stubGlobal('fetch', provider)
  vi.clearAllMocks()
  auth.mockResolvedValue({ ok: true, method: 'user' })
  client = fakeSupabase(tables)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
async function audit() {
  const { GET } = await import('@/app/api/finance/audit/investments/route')
  return GET(new NextRequest('https://example.test/api/finance/audit/investments'))
}

it('runs the investment audit with real summary and WEST calculations', async () => {
  const times: number[] = []
  let body
  for (let i = 0; i < (benchmark ? 25 : 1); i++) {
    provider.mockClear()
    stockQuotes.mockClear()
    const start = performance.now()
    const response = await audit()
    body = await response.json()
    if (i >= 4) times.push(performance.now() - start)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  }
  if (benchmark) {
    const median = times.sort((a, b) => a - b)[10]
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
    console.log({ median, providerCalls: provider.mock.calls.length, digest })
  }
  if (!benchmark) expect(provider).toHaveBeenCalledTimes(1)
  expect(stockQuotes).toHaveBeenCalledTimes(1)
  expect(body.summary).toMatchObject({ monthly_income: 65000, debt_to_income: 10, total_debt: 95000, usd_mxn: 19 })
}, 10000)

it('starts stock pricing before the crypto provider finishes', async () => {
  let stockStarted = false
  provider.mockImplementationOnce(async () => {
    await wait()
    stockStarted = stockQuotes.mock.calls.length === 1
    return Response.json({ bitcoin: { usd: 100, mxn: 1900 } })
  })
  expect((await audit()).status).toBe(200)
  expect(stockStarted).toBe(true)
})

it('skips valuations on auth and initial holdings read failures', async () => {
  auth.mockResolvedValueOnce({ ok: false, response: Response.json({ error: 'unauthorized' }, { status: 401 }) })
  expect((await audit()).status).toBe(401)
  client = fakeSupabase(tables, ['finance_stock_holdings'])
  expect((await audit()).status).toBe(503)
  expect(stockQuotes).not.toHaveBeenCalled()
  expect(provider).not.toHaveBeenCalled()
})

it('allows missing WEST enrichment and still fails on summary errors', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  client = fakeSupabase(tables, ['finance_real_estate_targets'])
  expect((await audit()).status).toBe(200)
  client = fakeSupabase(tables, ['finance_budgets'])
  expect((await audit()).status).toBe(500)
})
