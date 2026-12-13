// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { fakeSupabase } from '../lib/summary/fake-supabase'

const benchmark = process.env.BENCH_SUMMARY === '1'
const wait = (ms: number) => benchmark ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve()
const now = new Date('2026-12-28T12:00:00Z')
const tables = {
  finance_real_estate_targets: [{ is_active: true, target_amount: 10_000_000, delivery_date: '2027-12-31' }],
  finance_crypto_holdings: [{ symbol: 'BTC', quantity: 2 }],
  finance_categories: [{ id: 'a', name: 'Groceries' }],
  finance_budgets: [{ category_id: 'a', amount: 10000 }],
  finance_transactions: Array.from({ length: 12 * 90 }, (_, i) => ({
    id: String(i),
    transaction_date: `2026-${String(1 + Math.floor(i / 90)).padStart(2, '0')}-${String(1 + i % 28).padStart(2, '0')}`,
    category_id: 'a',
    type: i % 90 ? 'expense' : 'income',
    amount_mxn: i % 90 ? 50 : 100000,
  })),
}

const reads: string[] = []
const client = fakeSupabase(tables)
const from = client.from.bind(client)
client.from = (table: string) => {
  const chain = from(table)
  const read = async () => {
    reads.push(table)
    await wait(8)
  }
  // Only query builders are delayed. No write, generation or network traffic.
  const query = chain as unknown as PromiseLike<unknown>
  const then = query.then.bind(query)
  return Object.assign(chain, {
    then: (resolve: (value: unknown) => void) => read().then(() => then(resolve)),
    maybeSingle: async () => { await read(); return { data: null } },
    insert: () => ({ error: null }),
    upsert: () => ({ error: null }),
  })
}
const quote = vi.fn(async () => {
  await wait(25)
  return { BTC: { usd: 100, mxn: 1900, change24h: 0 } }
})
vi.mock('@/lib/crypto-prices', () => ({ fetchCryptoPrices: quote }))
vi.mock('@/lib/widget-auth', () => ({ authorizeWidgetRequest: async () => ({ ok: true }) }))
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: async () => ({ ok: true, method: 'user' }) }))
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClientInfo: () => ({ client, degraded: false }),
  getAdminClient: () => client,
  withDegradedHeader: (response: Response) => response,
}))
let prompt = ''
beforeEach(() => {
  prompt = ''
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  vi.stubEnv('OPENAI_API_KEY', 'test-key')
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    prompt = JSON.parse(String(init.body)).messages[0].content
    return Response.json({ choices: [{ message: { content: '[]' } }] })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function load(route: string) {
  const url = 'https://example.test/api/finance/' + route
  if (route === 'summary') {
    const { buildSummary } = await import('@/lib/server/summary')
    return buildSummary(client, { now })
  }
  if (route === 'widget') {
    const { GET } = await import('@/app/api/finance/widget/route')
    return (await GET(new NextRequest(url))).json()
  }
  const { POST } = await import('@/app/api/finance/insights/route')
  const result = await POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ refresh: true }) }))
  expect(result.status).toBe(200)
  return prompt
}

it.each(['summary', 'widget', 'insights'])('loads %s using one WEST projection and one quote batch per request', async route => {
  const times: number[] = []
  let result
  for (let i = 0; i < (benchmark ? 25 : 1); i++) {
    reads.length = 0
    quote.mockClear()
    const start = performance.now()
    result = await load(route)
    if (i >= 4) times.push(performance.now() - start)
  }
  if (benchmark) {
    const median = times.sort((a, b) => a - b)[10]
    const digest = createHash('sha256').update(JSON.stringify(result)).digest('hex')
    console.log({ route, median, reads: reads.length, quotes: quote.mock.calls.length, digest })
  }
  if (route === 'summary') {
    expect(result).toMatchObject({ crypto: { total_value_mxn: 3800 }, west_plan: { months_to_delivery: 12 } })
    expect(result).not.toHaveProperty('west')
    expect(result).not.toHaveProperty('categories')
  } else if (route === 'widget') {
    expect(result).toMatchObject({ milestones: { west_months_to_delivery: 12 }, today: { spent: 150 } })
  } else {
    expect(result).toContain('WEST APARTMENT')
  }
  if (!benchmark) {
    for (const table of ['finance_real_estate_targets', 'finance_categories', 'finance_crypto_holdings']) {
      expect(reads.filter(t => t === table)).toHaveLength(1)
    }
    expect(quote).toHaveBeenCalledTimes(1)
  }
}, 15000)

it('retries quotes on the next request and flags both valuations as incomplete during outages', async () => {
  const { buildSummaryWithWest } = await import('@/lib/server/summary')
  quote.mockRejectedValueOnce(new Error('unavailable'))
  const down = await buildSummaryWithWest(client, { now })
  expect(down.west?.current_status.crypto_value_known).toBe(false)
  expect(down.summary.crypto?.prices_available).toBe(false)
  const up = await buildSummaryWithWest(client, { now })
  expect(up.west?.current_status.crypto_value).toBe(3800)
  expect(up.summary.crypto?.total_value_mxn).toBe(3800)
})

it('accepts quantity-only inputs without valuing unknown assets at zero', async () => {
  const { buildSummaryWithWest } = await import('@/lib/server/summary')
  const { loadCryptoInputs } = await import('@/lib/server/crypto')
  quote.mockClear()
  const inputs = loadCryptoInputs(client, 'quantities')
  const { west, summary } = await buildSummaryWithWest(client, { now, cryptoInputs: inputs })
  expect(quote).not.toHaveBeenCalled()
  expect(summary.crypto?.prices_available).toBe(false)
  expect(west?.current_status.crypto_value_known).toBe(false)
})
