// @vitest-environment node
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ trace: [] as string[], latency: false, tables: {} as Record<string, unknown[]>, fail: '' }))
vi.mock('@/lib/supabase-admin', () => {
  const client = { from: (table: string) => {
    let data = state.tables[table] ?? []
    const chain: Record<string, unknown> = {
      async then(resolve: (v: unknown) => unknown) {
        if (state.latency && table === 'finance_transactions') {
          await delay(20)
          state.trace.push('page')
        }
        return resolve({ data, error: state.fail === table ? { message: 'offline' } : null })
      },
    }
    for (const method of ['select', 'eq', 'gte', 'lte', 'lt', 'gt', 'in', 'contains', 'order', 'limit']) chain[method] = () => chain
    chain.range = (from: number, to: number) => {
      data = data.slice(from, to + 1)
      return chain
    }
    return chain
  } }
  return {
    ConfigError: class extends Error {},
    configErrorResponse: () => new Response(null, { status: 503 }),
    getAdminClientInfo: () => ({ client, degraded: false }),
    withDegradedHeader: (res: Response) => res,
  }
})
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: async () => ({ ok: true }) }))
vi.mock('@/lib/stock-prices', () => ({ fetchUsdMxn: async () => {
  if (state.latency) {
    state.trace.push('fx')
    await delay(35)
  }
  return { rate: 18.44, source: 'yahoo' }
} }))
import { GET } from '@/app/api/finance/forecast/route'

type Ev = { source_id: string; date: string; type: string; amount_mxn: number; name: string }

beforeEach(() => {
  state.tables = {}; state.fail = ''; state.latency = false; state.trace = []
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-02-01T02:00:00Z')) // still January 31 in Mexico City
})
afterEach(() => vi.useRealTimers())
const forecast = async (days = 60) => (await GET(new NextRequest(`http://localhost/api/finance/forecast?days=${days}`))).json()

describe('scheduled cash flow', () => {
  it('uses the household calendar and per-payment amounts for weekly income', async () => {
    state.tables.finance_income_sources = [{ id: 'weekly', name: 'Weekly pay', amount: 1000, frequency: 'weekly' }]
    const data = await forecast()
    expect(data.period.start).toBe('2026-01-31')
    const income = data.events.filter((event: Ev) => event.source_id === 'weekly')
    expect(income.length).toBeGreaterThan(1)
    expect(income.every((event: Ev) => event.amount_mxn === 1000)).toBe(true)
  })
  it('keeps month-end subscription dates and respects future salary starts', async () => {
    state.tables.finance_recurring = [{ id: 'month-end', next_due_date: '2026-01-31', frequency: 'monthly', amount: 100, name: 'Monthly bill' }]
    state.tables.finance_recurring_income = [{ id: 'future', name: 'Future salary', recurrence: 'monthly', day_of_month: 31, amount: 2000, start_date: '2026-03-01', active: true }]
    const data = await forecast()
    expect(data.events.filter((e: Ev) => e.source_id === 'month-end').map((e: Ev) => e.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
    expect(data.events.filter((e: Ev) => e.source_id === 'future').map((e: Ev) => e.date)).toEqual(['2026-03-31'])
  })
  it('tops monthly income up to the observed baseline without the yearly bonus spread', async () => {
    state.tables.finance_income_sources = [{ id: 'agui', name: 'Aguinaldo', amount: 36000, frequency: 'yearly', pay_month: 12, pay_day: 20 }]
    state.tables.finance_transactions = ['2025-10', '2025-11', '2025-12'].map((m, i) => ({ id: `i${i}`, type: 'income', amount: 200000, amount_mxn: 200000, transaction_date: `${m}-15` }))
    const data = await forecast()
    const top = data.events.filter((event: Ev) => event.source_id === 'observed-income-baseline')
    expect(top.length).toBeGreaterThan(0)
    // 200,000 observed − 0 configured monthly cash; the 3,000/mo aguinaldo spread is a December lump, not a monthly cut.
    expect(top.every((event: Ev) => event.amount_mxn === 200000)).toBe(true)
  })
  it('keeps debt payments in the schedule', async () => {
    state.tables.finance_debts = [{ id: 'debt', name: 'Loan', balance: 5000, minimum_payment: 500 }]
    const data = await forecast()
    expect(data.events.some((e: Ev) => e.type === 'debt')).toBe(true)
  })
  it('returns an error when source data is incomplete', async () => {
    state.fail = 'finance_recurring'
    expect((await GET(new NextRequest('http://localhost/api/finance/forecast'))).status).toBe(503)
  })
})

describe('forecast realism (F09, F08)', () => {
  beforeEach(() => vi.setSystemTime(new Date('2026-10-28T18:00:00Z')))

  it('drops past plan events and settles October prenatal care on the month\'s spending', async () => {
    state.tables.finance_categories = [{ id: 'health', name: 'Health' }]
    state.tables.finance_transactions = [
      { id: 't1', transaction_date: '2026-10-05', type: 'expense', amount_mxn: 2800, category_id: 'health', merchant: 'Eco bebe', tags: [] },
      { id: 't2', transaction_date: '2026-10-20', type: 'expense', amount_mxn: 2100, category_id: 'health', merchant: 'Cita gine', tags: [] },
    ]
    const data = await forecast()
    const planned = data.events.filter((e: Ev) => e.source_id === 'baby-plan')
    expect(planned.every((e: Ev) => e.date >= '2026-10-28')).toBe(true)
    expect(planned.some((e: Ev) => e.date.startsWith('2026-10'))).toBe(false)
    expect(planned.map((e: Ev) => e.date)).toContain('2026-11-15')
  })

  it('adds a daily variable-spend outflow from the last 3 complete months', async () => {
    state.tables.finance_transactions = ['2026-07', '2026-08', '2026-09'].flatMap(m => [
      { id: `${m}-g`, transaction_date: `${m}-10`, type: 'expense', amount_mxn: 31000, merchant: 'Groceries', tags: [] },
      { id: `${m}-r`, transaction_date: `${m}-01`, type: 'expense', amount_mxn: 35000, merchant: 'Rent', tags: ['auto-recurring'] },
    ])
    const data = await forecast(30)
    expect(data.assumptions.typical_variable_monthly).toBe(31000)
    expect(data.series[0].variable_outflow).toBe(1000) // Oct: 31,000 / 31
    // 4 Oct days at 1,000 + 3 Nov days at 31,000/30, plus October's prenatal
    // event, still unpaid, due today.
    expect(data.summary.next_7_days.net).toBe(-(4000 + 3100 + 4000))
    expect(data.summary.total_outflow).toBeGreaterThan(29000)
  })

  it('schedules the 90k WEST balloon on its date and computes highlights from the series', async () => {
    state.tables.finance_real_estate_targets = [{ id: 'west', is_active: true, lump_sum_date: '2026-12-01', lump_sum_amount: 90000, monthly_payment: 10000, monthly_payment_end: '2027-03-01' }]
    state.tables.finance_recurring = [{ id: 'west-sub', name: 'WEST', amount: 10000, frequency: 'monthly', next_due_date: '2026-11-01' }]
    const data = await forecast(60)
    const lump = data.events.filter((e: Ev) => e.source_id === 'west-lump')
    expect(lump).toEqual([expect.objectContaining({ date: '2026-12-01', amount_mxn: -90000 })])
    // The monthly payment is already a subscription — not scheduled twice.
    expect(data.events.some((e: Ev) => e.source_id === 'west-monthly')).toBe(false)
    expect(data.summary.next_7_days.events).toBe(2) // unpaid Oct prenatal (today) + WEST sub on Nov 1
  })

  it('pays a yearly aguinaldo in December, not on the 1st of next October', async () => {
    state.tables.finance_income_sources = [{ id: 'agui', name: 'Laura aguinaldo', amount: 37400, frequency: 'yearly' }]
    const data = await forecast(90)
    expect(data.events.filter((e: Ev) => e.source_id === 'agui').map((e: Ev) => e.date)).toEqual(['2026-12-20'])
  })
})

describe('the Dec 2026 USD salary switch', () => {
  beforeEach(() => vi.setSystemTime(new Date('2026-11-23T18:00:00Z')))

  it('pays the USD salary at the live rate from Dec 1 and never the ended 120k', async () => {
    state.tables.finance_recurring_income = [
      { id: 'mxn', name: 'Nexaminds Salary', recurrence: 'monthly', day_of_month: 1, amount: 120000, currency: 'MXN', start_date: null, end_date: '2026-11-30', active: true },
      { id: 'usd', name: 'Nexaminds Salary (USD)', recurrence: 'monthly', day_of_month: 1, amount: 7500, currency: 'USD', start_date: '2026-12-01', end_date: null, active: true },
    ]
    const data = await forecast(60)
    const income = data.events.filter((e: Ev) => e.type === 'recurring_income')
    expect(income.map((e: Ev) => [e.source_id, e.date, e.amount_mxn])).toEqual([['usd', '2026-12-01', 138300], ['usd', '2027-01-01', 138300]])
  })
})

describe('monthly payment board', () => {
  it('uses posted amounts and exact bill dates without changing the forecast', async () => {
    state.tables.finance_recurring = [
      { id: 'r', name: 'Internet', next_due_date: '2026-01-24', frequency: 'weekly', amount: 200, category_id: 'u' },
      { id: 's', name: 'Gas', next_due_date: '2026-01-22', frequency: 'monthly', amount: 50 },
    ]
    state.tables.finance_categories = [{ id: 'u', name: 'Utilities' }]
    state.tables.finance_transactions = [
      { type: 'expense', recurring_id: 'r', transaction_date: '2026-01-24', amount_mxn: 180, owner: 'laura' },
      { type: 'expense', recurring_id: 'r', transaction_date: '2026-01-31', amount_mxn: 195 },
      { type: 'expense', recurring_id: 'r', transaction_date: '2025-12-15', amount_mxn: 100 },
      { type: 'expense', transaction_date: '2026-01-31', merchant: 'Gas', amount_mxn: 50 },
    ]
    const original = await forecast(31)
    expect(original.payments).toBeUndefined()
    const data = await (await GET(new NextRequest('http://localhost/api/finance/forecast?days=31&payments=1'))).json()
    expect(data.series).toEqual(original.series)
    expect(data.summary).toEqual(original.summary)
    expect(data.payments.filter((row: Ev) => row.name === 'Internet')).toEqual([
      expect.objectContaining({ date: '2026-01-24', amount: 180, status: 'Paid', owner: 'laura' }),
      expect.objectContaining({ date: '2026-01-31', amount: 195, status: 'Paid' }),
    ])
    expect(data.payments).toContainEqual(expect.objectContaining({ name: 'Gas', status: 'Overdue', amount: 50 }))
    expect(data.payments.every((row: Ev) => row.date.startsWith('2026-01'))).toBe(true)
    const scoped = await (await GET(new NextRequest('http://localhost/api/finance/forecast?payments=1&owner=Laura'))).json()
    expect(scoped.payments).toBeUndefined()
  })
})

it('uses complete months across pages and keeps scheduled spending out of the daily rate', async () => {
  const benchmark = process.env.BENCH_FORECAST === '1'
  const perMonth = benchmark ? 1200 : 250
  const months = ['2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01']
  state.tables.finance_transactions = months.flatMap((month, i) =>
    Array.from({ length: perMonth }, (_, j) => ({
      id: month + '-' + j, type: 'expense', transaction_date: month + '-10',
      merchant: j % 5 === 0 ? 'WEST' : 'Groceries', tags: j % 5 === 1 ? ['auto-msi'] : [],
      amount_mxn: 10 * (i + 1),
    })))
  const samples: number[] = []
  let data
  for (let i = 0; i < (benchmark ? 106 : 1); i++) {
    const start = performance.now()
    data = await forecast()
    if (i >= 5) samples.push(performance.now() - start)
  }
  // October, November and December contain 30, 40 and 50 MXN purchases.
  expect(data.assumptions.typical_variable_monthly).toBe(perMonth * 0.6 * 40)
  if (benchmark) console.log('Forecast median ms', samples.sort((a,b) => a-b)[50],
    createHash('sha256').update(JSON.stringify(data)).digest('hex'))
})

it('starts the USD conversion alongside ledger paging', async () => {
  state.latency = true
  state.tables.finance_recurring_income = [
    { id: 'usd', name: 'Salary', recurrence: 'monthly', day_of_month: 10, amount: 1000, currency: 'USD', active: true },
  ]
  state.tables.finance_transactions = Array.from({ length: 1250 }, (_, i) => ({
    id: String(i), transaction_date: '2025-11-10', type: 'expense', amount_mxn: 10,
  }))
  const benchmark = process.env.BENCH_FORECAST === '1'
  const samples = []
  for (let i = 0; i < (benchmark ? 11 : 1); i++) {
    state.trace = []
    const start = performance.now()
    const data = await forecast()
    samples.push(performance.now() - start)
    expect(data.events).toContainEqual(expect.objectContaining({ source_id: 'usd', amount_mxn: 18440 }))
  }
  if (benchmark) console.log('With FX median ms', samples.sort((a,b) => a-b)[5], state.trace)
  else expect(state.trace).toEqual(['fx', 'page', 'page'])
})

it('keeps a personal schedule independent of the household transaction ledger', async () => {
  state.latency = true
  state.tables.finance_transactions = Array.from({ length: 1250 }, (_, i) => ({
    id: String(i), transaction_date: '2025-11-10', type: 'expense', amount_mxn: 10,
  }))
  state.tables.finance_recurring = [
    { id: 'r', name: 'Rent', amount: 8000, owner: 'laura', frequency: 'monthly', next_due_date: '2026-02-01' },
    { id: 's', name: 'Internet', amount: 200, owner: 'Bernardo', frequency: 'monthly', next_due_date: '2026-02-01' },
  ]
  const benchmark = process.env.BENCH_FORECAST === '1'
  const samples = []
  let data
  for (let i = 0; i < (benchmark ? 11 : 1); i++) {
    state.trace = []
    const start = performance.now()
    data = await (await GET(new NextRequest('http://localhost/api/finance/forecast?owner=Laura&payments=1'))).json()
    samples.push(performance.now() - start)
    expect(data.events.map((e: Ev) => e.name)).toEqual(['Rent', 'Rent'])
    expect(data.assumptions.typical_variable_monthly).toBe(0)
    expect(data.payments).toBeUndefined()
  }
  if (benchmark) console.log('Personal median ms', samples.sort((a,b) => a-b)[5], state.trace,
    createHash('sha256').update(JSON.stringify(data)).digest('hex'))
  else expect(state.trace).toEqual([])
})

it('keeps a failed household ledger read visible and skips unneeded owner lookups', async () => {
  for (const table of ['finance_transactions', 'finance_categories', 'finance_real_estate_targets']) {
    state.fail = table
    const response = await GET(new NextRequest('http://localhost/api/finance/forecast'))
    expect(response.status).toBe(503)
    expect(await response.json()).toHaveProperty('error')
    expect((await GET(new NextRequest('http://localhost/api/finance/forecast?owner=Laura'))).status).toBe(200)
  }
})
