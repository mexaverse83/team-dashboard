// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  rows: [] as Row[],
  migrated: true,
  readError: null as null | { message: string },
  writes: [] as Array<{ op: string; row: Row }>,
  current: { id: 'r1', start_date: null, end_date: null } as Row | null,
}))
const fx = vi.hoisted(() => ({ rate: 18.44 as number | null, calls: 0 }))

vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: async () => ({ ok: true }) }))
vi.mock('@/lib/stock-prices', () => ({
  fetchUsdMxn: async () => { fx.calls++; return fx.rate ? { rate: fx.rate, source: 'yahoo' } : null },
}))
vi.mock('@/lib/supabase-admin', () => {
  class ConfigError extends Error {}
  // Before the migration PostgREST rejects a write naming currency/end_date.
  const result = (row: Row) => {
    if (!state.migrated && ('currency' in row || 'end_date' in row)) {
      return { data: null, error: { code: 'PGRST204', message: `Could not find the '${'currency' in row ? 'currency' : 'end_date'}' column of 'finance_recurring_income' in the schema cache` } }
    }
    return { data: { id: 'r1', ...row }, error: null }
  }
  return {
    ConfigError,
    getAdminClient: () => ({
      from: () => {
        let pending: Row | null = null
        const chain: Record<string, unknown> = {}
        chain.select = () => chain
        chain.order = () => chain
        chain.eq = () => chain
        chain.insert = (row: Row) => { state.writes.push({ op: 'insert', row }); pending = row; return chain }
        chain.update = (row: Row) => { state.writes.push({ op: 'update', row }); pending = row; return chain }
        chain.single = async () => pending ? result(pending) : { data: state.current, error: state.current ? null : { code: 'PGRST116', message: 'no rows' } }
        chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: state.rows, error: state.readError }).then(ok)
        return chain
      },
    }),
    configErrorResponse: () => Response.json({ error: 'config' }, { status: 503 }),
  }
})

import { GET, POST } from '@/app/api/finance/recurring-income/route'
import { PUT } from '@/app/api/finance/recurring-income/[id]/route'

const base = { name: 'Nexaminds Salary (USD)', amount: 7500, owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1 }
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/finance/recurring-income', { method: 'POST', body: JSON.stringify(body) }))
const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/finance/recurring-income/r1', { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'r1' }) })
const lastWrite = () => state.writes.at(-1)?.row

beforeEach(() => {
  state.rows = []; state.migrated = true; state.readError = null; state.writes = []
  state.current = { id: 'r1', start_date: null, end_date: null }
  fx.rate = 18.44; fx.calls = 0
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-23T18:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('GET /api/finance/recurring-income', () => {
  it('adds currency, status and the monthly MXN amount (USD at the live rate)', async () => {
    state.rows = [
      { id: 'mxn', name: 'Nexaminds Salary', amount: 120000, recurrence: 'monthly', currency: 'MXN', start_date: null, end_date: '2026-11-30', active: true },
      { id: 'usd', name: 'Nexaminds Salary (USD)', amount: 7500, recurrence: 'monthly', currency: 'USD', start_date: '2026-12-01', end_date: null, active: true },
    ]
    const body = await (await GET(new NextRequest('http://localhost/api/finance/recurring-income'))).json()
    expect(body.usd_mxn).toEqual({ rate: 18.44, source: 'yahoo' })
    expect(body.migration_pending).toBe(false)
    expect(body.data).toEqual([
      expect.objectContaining({ id: 'mxn', status: 'live', monthly_mxn: 120000, currency: 'MXN' }),
      expect.objectContaining({ id: 'usd', status: 'upcoming', monthly_mxn: 138300, currency: 'USD' }),
    ])
  })

  it('before the migration rows read as MXN with no end date, and no rate is fetched', async () => {
    state.rows = [{ id: 'mxn', name: 'Nexaminds Salary', amount: 120000, recurrence: 'monthly', start_date: null, active: true }]
    const body = await (await GET(new NextRequest('http://localhost/api/finance/recurring-income'))).json()
    expect(body.migration_pending).toBe(true)
    expect(body.usd_mxn).toBeNull()
    expect(body.data[0]).toMatchObject({ currency: 'MXN', end_date: null, status: 'live', monthly_mxn: 120000 })
    expect(fx.calls).toBe(0)
  })

  it('answers 500 with an error on a read failure, never 200 + empty', async () => {
    state.readError = { message: 'offline' }
    const res = await GET(new NextRequest('http://localhost/api/finance/recurring-income'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'offline' })
  })
})

describe('POST /api/finance/recurring-income', () => {
  it('creates a USD row with a start date', async () => {
    const res = await post({ ...base, currency: 'usd', start_date: '2026-12-01' })
    expect(res.status).toBe(201)
    expect(lastWrite()).toMatchObject({ currency: 'USD', start_date: '2026-12-01', end_date: null, amount: 7500 })
  })

  it('rejects an unknown currency, a bad date and an end before the start', async () => {
    expect((await post({ ...base, currency: 'EUR' })).status).toBe(400)
    expect((await post({ ...base, end_date: '2026-02-30' })).status).toBe(400)
    const res = await post({ ...base, start_date: '2026-12-01', end_date: '2026-11-30' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/end_date/)
    expect((await post({ ...base, amount: -5 })).status).toBe(400)
    expect(state.writes).toEqual([])
  })

  it('before the migration: a USD row answers 409 "database update pending"', async () => {
    state.migrated = false
    const res = await post({ ...base, currency: 'USD', start_date: '2026-12-01' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ reason: 'migration_pending', error: expect.stringMatching(/Database update pending/) })
  })

  it('before the migration: a plain MXN row still saves (the columns are dropped)', async () => {
    state.migrated = false
    const res = await post({ ...base, amount: 120000, currency: 'MXN', end_date: null })
    expect(res.status).toBe(201)
    expect(lastWrite()).not.toHaveProperty('currency')
    expect(lastWrite()).not.toHaveProperty('end_date')
  })
})

describe('PUT /api/finance/recurring-income/:id', () => {
  it('sets an end date', async () => {
    const res = await put({ end_date: '2026-11-30' })
    expect(res.status).toBe(200)
    expect(lastWrite()).toEqual({ end_date: '2026-11-30' })
  })

  it('checks a lone end_date against the stored start_date', async () => {
    state.current = { id: 'r1', start_date: '2026-12-01', end_date: null }
    const res = await put({ end_date: '2026-11-30' })
    expect(res.status).toBe(400)
    expect(state.writes).toEqual([])
  })

  it('validates currency and dates', async () => {
    expect((await put({ currency: 'GBP' })).status).toBe(400)
    expect((await put({ start_date: 'tomorrow' })).status).toBe(400)
    expect(state.writes).toEqual([])
  })

  it('before the migration: an end date answers 409, an MXN edit still saves', async () => {
    state.migrated = false
    const blocked = await put({ end_date: '2026-11-30' })
    expect(blocked.status).toBe(409)
    expect((await blocked.json()).error).toMatch(/Database update pending/)
    const ok = await put({ name: 'Nexaminds Salary', amount: 120000, currency: 'MXN', end_date: null })
    expect(ok.status).toBe(200)
    expect(lastWrite()).toEqual({ name: 'Nexaminds Salary', amount: 120000 })
  })
})
