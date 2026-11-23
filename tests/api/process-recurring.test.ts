// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  fail: '',
  insert: vi.fn(),
  upsert: vi.fn(),
  update: vi.fn(),
  rpc: vi.fn(),
  upsertResult: null as null | ((table: string, row: Row) => { data: unknown; error: unknown }),
  insertResult: null as null | ((table: string, row: Row) => { error: unknown }),
  updateResult: null as null | ((table: string, row: Row) => { error: unknown }),
  auth: { ok: true, method: 'api-key' } as Record<string, unknown>,
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: state.rpc, from: (table: string) => {
  const filters: Array<[string, unknown]> = []
  const result = () => ({
    data: (state.tables[table] ?? []).filter(row => filters.every(([k, v]) => !(k in row) || row[k] === v)),
    error: state.fail === table ? { message: 'query failed' } : null,
  })
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve) }
  for (const method of ['select', 'gte', 'lte', 'order', 'limit', 'ilike']) chain[method] = () => chain
  chain.eq = (k: string, v: unknown) => { filters.push([k, v]); return chain }
  chain.insert = (row: unknown) => { state.insert(table, row); return Promise.resolve(state.insertResult?.(table, row as Row) ?? { error: null }) }
  chain.update = (row: unknown) => { state.update(table, row); return { eq: () => Promise.resolve(state.updateResult?.(table, row as Row) ?? { error: null }) } }
  chain.single = () => { const r = result(); return Promise.resolve({ data: (r.data as Row[])[0] ?? null, error: r.error }) }
  chain.upsert = (row: Row) => {
    state.upsert(table, row)
    const res = state.upsertResult?.(table, row) ?? { data: [{ id: 'new' }], error: null }
    const thenable = { select: () => Promise.resolve(res), then: (r: (v: unknown) => unknown) => Promise.resolve(res).then(r) }
    return thenable
  }
  return chain
} }) }))
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: async () => state.auth }))
const fx = vi.hoisted(() => ({ rate: 18.44 as number | null, calls: 0 }))
vi.mock('@/lib/stock-prices', () => ({
  fetchUsdMxn: async () => { fx.calls++; return fx.rate ? { rate: fx.rate, source: 'yahoo' } : null },
}))
import { GET, POST } from '@/app/api/finance/process-recurring/route'

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service')
  state.tables = { finance_monthly_savings: [{ month: '2026-08-01', owner: 'total' }] }; state.fail = ''
  state.insert.mockReset(); state.upsert.mockReset(); state.update.mockReset()
  state.rpc.mockReset().mockResolvedValue({ data: null, error: null })
  state.upsertResult = null; state.insertResult = null; state.updateResult = null
  state.auth = { ok: true, method: 'api-key' }
  fx.rate = 18.44; fx.calls = 0
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-08T15:00:00Z'))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
const process = () => POST(new NextRequest('http://localhost/api/finance/process-recurring', { method: 'POST' }))
const txUpserts = () => state.upsert.mock.calls.filter(([t]) => t === 'finance_transactions').map(([, row]) => row as Row)
const closes = () => state.rpc.mock.calls.filter(([fn]) => fn === 'finance_close_month').map(([, args]) => args.p_month)

describe('recurring processor safeguards', () => {
  it('never inserts when a subscription duplicate check fails', async () => {
    state.tables.finance_recurring = [{ id: 'sub', name: 'Internet', amount: 500, currency: 'MXN', frequency: 'monthly', next_due_date: '2026-09-01' }]
    state.fail = 'finance_transactions'
    const response = await process()
    expect(response.status).toBe(503)
    expect(state.insert.mock.calls.some(([t]) => t === 'finance_transactions')).toBe(false)
    expect(state.upsert.mock.calls.some(([t]) => t === 'finance_transactions')).toBe(false)
    expect(closes()).toEqual([])
  })
  it('does not silently equate USD and MXN, and reports it as a warning that does not block close', async () => {
    state.tables.finance_recurring = [{ id: 'sub', name: 'USD subscription', amount: 20, currency: 'USD', frequency: 'monthly', next_due_date: '2026-09-01' }]
    const response = await process()
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(txUpserts()).toEqual([])
    expect(body.item_warnings).toEqual([{ item: 'Subscription USD subscription', message: expect.stringContaining('MXN') }])
    expect(body.results.errors).toEqual([])
  })
  it('an item warning does not stop an unrelated month close', async () => {
    state.tables.finance_monthly_savings = [{ month: '2026-07-01', owner: 'total' }]
    state.tables.finance_recurring = [{ id: 'sub', name: 'Odd', amount: 20, currency: 'MXN', frequency: 'fortnightly', next_due_date: '2026-09-01' }]
    const response = await process()
    expect(response.status).toBe(200)
    expect(closes()).toEqual(['2026-08-01'])
    expect((await response.json()).closed_months.map((m: { month: string }) => m.month)).toEqual(['2026-08-01'])
  })
  it('defers month close when a budget lookup fails', async () => {
    state.fail = 'finance_budgets'
    expect((await process()).status).toBe(503)
    expect(closes()).toEqual([])
  })
  it('stops at the first failed atomic close and makes the failure observable', async () => {
    state.tables.finance_monthly_savings = [{ month: '2026-06-01', owner: 'total' }]
    state.rpc.mockImplementation(async (fn: string) => fn === 'finance_close_month' ? { error: { message: 'migration missing' } } : { data: null, error: null })
    const response = await process()
    expect(response.status).toBe(503)
    expect(closes()).toEqual(['2026-07-01'])
    expect((await response.json()).ok).toBe(false)
  })
  it('closes three prior months when there is no snapshot history', async () => {
    state.tables.finance_monthly_savings = []
    expect((await process()).status).toBe(200)
    expect(closes()).toEqual(['2026-06-01', '2026-07-01', '2026-08-01'])
  })
})

describe('debt sync', () => {
  const sub = { id: 'sub', name: 'Car loan', amount: 5000, currency: 'MXN', frequency: 'monthly', next_due_date: '2026-09-01', debt_id: 'debt-1' }
  it('counts the payment only when both writes succeed', async () => {
    state.tables.finance_recurring = [sub]
    state.tables.finance_debts = [{ id: 'debt-1', balance: 50000, interest_rate: 12 }]
    const body = await (await process()).json()
    expect(body.results.debt_payments).toBe(1)
    expect(body.results.errors).toEqual([])
  })
  it('reports a failed balance update instead of claiming the payment', async () => {
    state.tables.finance_recurring = [sub]
    state.tables.finance_debts = [{ id: 'debt-1', balance: 50000, interest_rate: 12 }]
    state.updateResult = table => ({ error: table === 'finance_debts' ? { message: 'permission denied' } : null })
    const response = await process()
    const body = await response.json()
    expect(response.status).toBe(503)
    expect(body.results.debt_payments).toBe(0)
    expect(body.results.errors).toEqual(expect.arrayContaining([expect.stringMatching(/^Debt sync Car loan: balance update: permission denied/)]))
  })
  it('does not touch the balance when the payment insert fails', async () => {
    state.tables.finance_recurring = [sub]
    state.tables.finance_debts = [{ id: 'debt-1', balance: 50000, interest_rate: 12 }]
    state.insertResult = table => ({ error: table === 'finance_debt_payments' ? { message: 'constraint' } : null })
    const body = await (await process()).json()
    expect(body.results.debt_payments).toBe(0)
    expect(state.update.mock.calls.some(([t]) => t === 'finance_debts')).toBe(false)
    expect(body.results.errors).toEqual(expect.arrayContaining([expect.stringMatching(/payment insert: constraint/)]))
  })
})

describe('MSI catch-up', () => {
  it('posts each missed period at its due day and this month at the due day once passed', async () => {
    state.tables.finance_installments = [{ id: 'msi', name: 'Laptop', installment_count: 12, installment_amount: 1000, start_date: '2026-06-05', payments_made: 1, owner: 'bernardo', credit_card: null }]
    state.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'finance_post_msi_payment' ? 'tx-id' : null, error: null }))
    const body = await (await process()).json()
    const posts = state.rpc.mock.calls.filter(([fn]) => fn === 'finance_post_msi_payment').map(([, a]) => [a.p_number, a.p_tx.transaction_date, a.p_tx.owner])
    expect(posts).toEqual([[2, '2026-07-05', 'Bernardo'], [3, '2026-08-05', 'Bernardo'], [4, '2026-09-05', 'Bernardo']])
    expect(body.results.installments).toBe(3)
  })
  it('dates the current month today when the due day has not arrived', async () => {
    state.tables.finance_installments = [{ id: 'msi', name: 'Phone', installment_count: 6, installment_amount: 500, start_date: '2026-08-20', payments_made: 1 }]
    await process()
    const posts = state.rpc.mock.calls.filter(([fn]) => fn === 'finance_post_msi_payment').map(([, a]) => a.p_tx.transaction_date)
    expect(posts).toEqual(['2026-09-08'])
  })
  it('falls back to insert + advance when the atomic RPC is not installed', async () => {
    state.tables.finance_installments = [{ id: 'msi', name: 'Phone', installment_count: 6, installment_amount: 500, start_date: '2026-09-01', payments_made: 0 }]
    state.rpc.mockImplementation(async (fn: string) => fn === 'finance_post_msi_payment'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.finance_post_msi_payment' } }
      : { data: null, error: null })
    const body = await (await process()).json()
    expect(txUpserts()).toHaveLength(1)
    expect(state.update).toHaveBeenCalledWith('finance_installments', { payments_made: 1 })
    expect(body.item_warnings.map((w: { message: string }) => w.message).join()).toContain('msi-atomic')
  })
})

describe('idempotency and income', () => {
  it('ignores a duplicate insert that loses the race to the unique index', async () => {
    state.tables.finance_recurring = [{ id: 'sub', name: 'Internet', amount: 500, currency: 'MXN', frequency: 'monthly', next_due_date: '2026-09-01' }]
    state.upsertResult = (table) => table === 'finance_transactions' ? { data: [], error: null } : { data: [{}], error: null }
    const response = await process()
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.results.subscriptions).toBe(0)
    expect(body.results.duplicates_ignored).toBe(1)
    expect(state.update).toHaveBeenCalledWith('finance_recurring', { next_due_date: '2026-10-01' })
  })
  it('keeps the new id columns when only the unique index is missing', async () => {
    state.tables.finance_recurring_income = [{ id: 'ri', name: 'Salary', amount: 50000, owner: 'laura', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true }]
    state.upsertResult = (table) => table === 'finance_transactions'
      ? { data: null, error: { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } }
      : { data: [{}], error: null }
    const body = await (await process()).json()
    const inserted = state.insert.mock.calls.filter(([t]) => t === 'finance_transactions').map(([, row]) => row as Row)
    expect(inserted).toHaveLength(1)
    expect(inserted[0]).toMatchObject({ recurring_income_id: 'ri' })
    expect(body.results.income).toBe(1)
    expect(body.item_warnings.map((w: { message: string }) => w.message).join()).toContain('Duplicate guards')
  })
  it('strips the new id columns only when a column is missing', async () => {
    state.tables.finance_recurring_income = [{ id: 'ri', name: 'Salary', amount: 50000, owner: 'laura', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true }]
    state.upsertResult = (table) => table === 'finance_transactions' ? { data: null, error: { code: '42P10', message: 'no unique or exclusion constraint' } } : { data: [{}], error: null }
    state.insertResult = (table, row) => table === 'finance_transactions' && 'recurring_income_id' in row
      ? { error: { code: 'PGRST204', message: "Could not find the 'recurring_income_id' column in the schema cache" } }
      : { error: null }
    const body = await (await process()).json()
    const inserted = state.insert.mock.calls.filter(([t]) => t === 'finance_transactions').map(([, row]) => row as Row)
    expect(inserted).toHaveLength(2)
    expect(inserted[1]).not.toHaveProperty('recurring_income_id')
    expect(body.results.income).toBe(1)
  })
  it('warns when a catch-up post lands in a month that is already closed', async () => {
    state.tables.finance_installments = [{ id: 'msi', name: 'Laptop', installment_count: 12, installment_amount: 1000, start_date: '2026-06-05', payments_made: 1 }]
    state.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'finance_post_msi_payment' ? 'tx-id' : null, error: null }))
    const body = await (await process()).json()
    expect(body.item_warnings).toEqual([
      { item: 'Month 2026-07', message: expect.stringContaining('after the month was closed') },
      { item: 'Month 2026-08', message: expect.stringContaining('after the month was closed') },
    ])
  })
  it('posts the latest start_date row per income name, dated at day_of_month', async () => {
    state.tables.finance_recurring_income = [
      { id: 'old', name: 'Freelance', amount: 14000, owner: 'bernardo', category: 'freelance', recurrence: 'monthly', day_of_month: 1, active: true, start_date: null },
      { id: 'new', name: 'Freelance', amount: 18500, owner: 'bernardo', category: 'freelance', recurrence: 'monthly', day_of_month: 1, active: true, start_date: '2026-09-01' },
      { id: 'later', name: 'Bonus', amount: 1000, owner: 'laura', category: 'bonus', recurrence: 'monthly', day_of_month: 15, active: true, start_date: null },
    ]
    await process()
    const rows = txUpserts()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ amount: 18500, recurring_income_id: 'new', owner: 'Bernardo', transaction_date: '2026-09-01' })
  })
  it('canonicalizes income-source owners and never posts them as null when the name says who', async () => {
    state.tables.finance_income_sources = [{ id: 'src', name: 'Laura side gig', type: 'freelance', amount: 3000, currency: 'MXN', frequency: 'monthly', owner: null }]
    await process()
    expect(txUpserts()[0]).toMatchObject({ owner: 'Laura', income_source_id: 'src' })
  })
  it('posts a yearly source only in its pay_month', async () => {
    state.tables.finance_income_sources = [{ id: 'agui', name: 'Laura aguinaldo', type: 'salary', amount: 37400, frequency: 'yearly', owner: 'laura', pay_month: 12 }]
    await process()
    expect(txUpserts()).toEqual([])
  })
  it('stops a subscription at its end_date and deactivates it', async () => {
    state.tables.finance_recurring = [{ id: 'west', name: 'WEST', amount: 10000, currency: 'MXN', frequency: 'monthly', next_due_date: '2026-09-01', end_date: '2026-08-31' }]
    await process()
    expect(txUpserts()).toEqual([])
    expect(state.update).toHaveBeenCalledWith('finance_recurring', { is_active: false })
  })
  it('logs each run to the automation ledger', async () => {
    await process()
    expect(state.insert.mock.calls.find(([t]) => t === 'finance_automation_runs')?.[1]).toMatchObject({ job: 'process-recurring', status: 'ok' })
    expect(state.upsert.mock.calls.find(([t]) => t === 'finance_automation_heartbeats')?.[1]).toMatchObject({ job: 'process-recurring', last_status: 'ok' })
  })
  it('refuses a writing GET from a browser session', async () => {
    state.auth = { ok: true, method: 'user' }
    const response = await GET(new NextRequest('http://localhost/api/finance/process-recurring'))
    expect(response.status).toBe(405)
  })
})

describe('recurring income schedule and USD', () => {
  const usdRow = { id: 'usd', name: 'Nexaminds Salary (USD)', amount: 7500, currency: 'USD', owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, start_date: '2026-09-01', end_date: null }
  const incomeRow = (row: Row) => { state.tables.finance_recurring_income = [row] }

  it('posts a USD row in USD with amount_mxn at the live rate and names the rate', async () => {
    incomeRow(usdRow)
    const body = await (await process()).json()
    expect(txUpserts()).toEqual([expect.objectContaining({
      type: 'income', amount: 7500, currency: 'USD', amount_mxn: 138300, merchant: 'Nexaminds Salary (USD)',
      transaction_date: '2026-09-01', recurring_income_id: 'usd', owner: 'Bernardo', source: 'recurring_income',
      description: expect.stringContaining('US$7,500 @ 18.44'),
    })])
    expect(body.results.income).toBe(1)
    expect(fx.calls).toBe(1)
  })

  it('rounds amount_mxn to cents', async () => {
    fx.rate = 18.43217
    incomeRow({ ...usdRow, amount: 7500.5 })
    await process()
    expect(txUpserts()[0]).toMatchObject({ amount: 7500.5, amount_mxn: Math.round(7500.5 * 18.43217 * 100) / 100 })
  })

  it('never posts a guessed conversion: no rate → no post, a warning, retried next run', async () => {
    fx.rate = null
    incomeRow(usdRow)
    const response = await process()
    const body = await response.json()
    expect(txUpserts()).toEqual([])
    expect(state.insert.mock.calls.some(([t]) => t === 'finance_transactions')).toBe(false)
    expect(response.status).toBe(200)
    expect(body.item_warnings).toEqual([{ item: 'Recurring income Nexaminds Salary (USD)', message: expect.stringMatching(/no live USD\/MXN rate/) }])
    expect(state.insert.mock.calls.find(([t]) => t === 'finance_automation_runs')?.[1]).toMatchObject({ job: 'process-recurring', status: 'warning' })
  })

  it('posts an MXN row as MXN without fetching a rate', async () => {
    incomeRow({ ...usdRow, id: 'mxn', name: 'Nexaminds Salary', amount: 120000, currency: 'MXN', start_date: null })
    await process()
    expect(txUpserts()[0]).toMatchObject({ amount: 120000, currency: 'MXN', amount_mxn: 120000, description: 'Auto: Nexaminds Salary (salary)' })
    expect(fx.calls).toBe(0)
  })

  it('treats a row without a currency column (pre-migration) as MXN', async () => {
    const legacy = Object.fromEntries(Object.entries(usdRow).filter(([k]) => k !== 'currency' && k !== 'end_date'))
    incomeRow({ ...legacy, amount: 120000 })
    await process()
    expect(txUpserts()[0]).toMatchObject({ amount: 120000, currency: 'MXN', amount_mxn: 120000 })
  })

  it('skips a row after its end_date', async () => {
    incomeRow({ ...usdRow, currency: 'MXN', start_date: null, end_date: '2026-08-31' })
    await process()
    expect(txUpserts()).toEqual([])
  })

  it('still posts in the month its end_date falls in, on or before the end', async () => {
    incomeRow({ ...usdRow, currency: 'MXN', start_date: null, end_date: '2026-09-30' })
    await process()
    expect(txUpserts()).toHaveLength(1)
  })

  it('skips a row before its start_date, including a pay day earlier in the start month', async () => {
    incomeRow({ ...usdRow, start_date: '2026-10-01' })
    await process()
    incomeRow({ ...usdRow, start_date: '2026-09-05' }) // pays on the 1st: first payment is October
    await process()
    expect(txUpserts()).toEqual([])
    expect(fx.calls).toBe(0)
  })

  it('the MXN → USD switch posts exactly one salary per month', async () => {
    state.tables.finance_recurring_income = [
      { ...usdRow, id: 'mxn', name: 'Nexaminds Salary', amount: 120000, currency: 'MXN', start_date: null, end_date: '2026-08-31' },
      usdRow,
    ]
    await process()
    expect(txUpserts().map(r => r.recurring_income_id)).toEqual(['usd'])
  })

  it('is idempotent: a USD salary already posted this month is not posted again', async () => {
    incomeRow(usdRow)
    state.tables.finance_transactions = [{ id: 'posted', source: 'recurring_income', merchant: 'Nexaminds Salary (USD)', transaction_date: '2026-09-01' }]
    const body = await (await process()).json()
    expect(txUpserts()).toEqual([])
    expect(body.results.income).toBe(0)
    expect(fx.calls).toBe(0)
  })

  it('a duplicate that loses the race to the unique index is ignored', async () => {
    incomeRow(usdRow)
    state.upsertResult = (table) => table === 'finance_transactions' ? { data: [], error: null } : { data: [{}], error: null }
    const body = await (await process()).json()
    expect(body.results.income).toBe(0)
    expect(body.results.duplicates_ignored).toBe(1)
  })
})
