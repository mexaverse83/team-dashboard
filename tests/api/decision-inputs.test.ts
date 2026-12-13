// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeSupabase } from '../lib/summary/fake-supabase'
import { householdBase } from '@/lib/family-decision'
import { payoffMarket, westPayoff } from '@/lib/west-payoff'

const bench = process.env.BENCH_DECISIONS === '1'
const wait = (ms: number) => bench ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve()
const tables = {
  finance_real_estate_targets: [{
    is_active: true, target_amount: 10_000_000, delivery_date: '2027-12-31', amount_paid: 1_500_000,
    monthly_payment: 20000, lump_sum_date: '2026-12-31', lump_sum_amount: 90000, sale_deposit_received: 7_500_000,
  }],
  finance_crypto_holdings: [{ symbol: 'BTC', quantity: 2 }],
  finance_categories: [{ id: 'a', name: 'Groceries' }],
  finance_budgets: [{ category_id: 'a', amount: 10000, budget_type: 'needs' }],
  finance_retirement: [{ owner: 'Laura', instrument_type: 'afore', current_balance: 450000, last_updated: null }],
  finance_transactions: Array.from({ length: 12 * 90 }, (_, i) => ({
    id: String(i),
    transaction_date: `2026-${String(1 + Math.floor(i / 90)).padStart(2, '0')}-${String(1 + i % 28).padStart(2, '0')}`,
    category_id: 'a',
    type: i % 90 ? 'expense' : 'income',
    amount_mxn: i % 90 ? 50 : 100000,
  })),
}
const reads: string[] = []
const failures: string[] = []
const client = fakeSupabase(tables, failures)
const from = client.from.bind(client)
client.from = (table: string) => {
  const chain = from(table)
  const query = chain as unknown as PromiseLike<unknown>
  const then = query.then.bind(query)
  return Object.assign(chain, {
    then: async (resolve: (value: unknown) => void) => {
      reads.push(table)
      await wait(8)
      return then(resolve)
    },
  })
}
const auth = vi.fn()
const quote = vi.fn(async () => {
  await wait(25)
  return Response.json({ bitcoin: { usd: 100, mxn: 1900 } })
})
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: auth }))
vi.mock('@/lib/supabase-admin', () => ({
  ConfigError: class ConfigError extends Error {},
  getAdminClientInfo: () => ({ client, degraded: false }),
  withDegradedHeader: (response: Response) => response,
}))

beforeEach(() => {
  reads.length = failures.length = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'))
  auth.mockResolvedValue({ ok: true, method: 'user' })
  vi.stubGlobal('fetch', quote)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const request = (path: string) => new NextRequest('https://example.test/api/finance/' + path)
async function get() {
  const { GET } = await import('@/app/api/finance/planner/decision-inputs/route')
  return GET(request('planner/decision-inputs'))
}

it('rejects unauthorized requests before accessing any table', async () => {
  auth.mockResolvedValueOnce({ ok: false, response: Response.json({}, { status: 401 }) })
  expect((await get()).status).toBe(401)
  expect(reads).toEqual([])
})

it.each(['finance_real_estate_targets', 'finance_retirement', 'finance_budgets'])('blocks decisions on a failed %s read', async table => {
  failures.push(table)
  const response = await get()
  expect(response.status).toBe(503)
  expect(await response.json()).toHaveProperty('error')
})

it('matches the full reports with a single mandatory WEST projection', async () => {
  const { GET: summary } = await import('@/app/api/finance/summary/route')
  const { GET: west } = await import('@/app/api/finance/investments/west-projection/route')
  const { GET: retirement } = await import('@/app/api/finance/retirement/route')
  const results = []
  for (const mode of ['full', 'snapshot']) {
    const times: number[] = []
    let bytes = 0
    let result
    for (let i = 0; i < (bench ? 25 : 1); i++) {
      reads.length = 0
      quote.mockClear()
      const start = performance.now()
      const requests = mode === 'full' ? [
        summary(request('summary?months=3')), west(request('investments/west-projection')), retirement(request('retirement')),
      ] : [get()]
      const responses = await Promise.all(requests)
      const raw = await Promise.all(responses.map(r => r.text()))
      if (i >= 4) times.push(performance.now() - start)
      expect(responses[0].headers.get('cache-control')).toBe('private, no-store')
      bytes = Buffer.byteLength(raw.join(''))
      const [first, projection, balances] = raw.map(row => JSON.parse(row))
      const base = mode === 'full' ? householdBase(first, projection, balances) : first.base
      const market = payoffMarket(projection ?? first.west)
      expect(base).toBeTruthy()
      result = { base, market, payoff: westPayoff(base, {}, undefined, market) }
    }
    if (bench) console.log({ mode, bytes, median: times.sort((a, b) => a - b)[10], reads: reads.length, quotes: quote.mock.calls.length })
    results.push(result)
  }
  expect(reads.filter(t => t === 'finance_real_estate_targets')).toHaveLength(1)
  expect(reads.filter(t => t === 'finance_crypto_holdings')).toHaveLength(1)
  expect(quote).not.toHaveBeenCalled()
  expect(results[1]).toEqual(results[0])
})
