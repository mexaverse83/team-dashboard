// @vitest-environment node
import { expect, it } from 'vitest'
import { Session } from 'node:inspector/promises'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildSummary } from '@/lib/server/summary'
import { addDaysKey } from '@/lib/dates'
import { fakeSupabase } from './summary/fake-supabase'

const now = new Date('2026-12-26T18:00:00Z')

it('includes the whole cutoff date across pages and finds older rows for the quieter owner', async () => {
  const rows = Array.from({ length: 1002 }, (_, i) => ({
    id: String(i).padStart(5, '0'), transaction_date: '2026-12-26',
    created_at: i < 999 ? null : '2026-12-26T12:00:00Z',
    type: 'expense', owner: 'bernardo', amount_mxn: 1,
  }))
  const summary = await buildSummary(fakeSupabase({
    finance_transactions: [
      ...rows,
      { ...rows[0], id: 'saving', category_id: 's', created_at: '2026-12-26T20:00:00Z' },
      { ...rows[0], id: 'transfer', type: 'transfer', created_at: '2026-12-26T20:00:00Z' },
      { ...rows[0], id: 'salary', type: 'income', owner: 'LAURA', transaction_date: '2026-12-02' },
    ],
    finance_budgets: [{ category_id: 's', budget_type: 'savings', amount: 2000 }],
  }), { now, west: false })
  expect(summary.recent_transactions?.map(t => t.id)).toEqual(['00999', '01000', '01001', '00000', '00001'])
  expect(summary.recent_by_owner?.Bernardo).toEqual(summary.recent_transactions)
  expect(summary.recent_by_owner?.Laura).toMatchObject([{ id: 'salary', owner: 'Laura' }])
  expect(summary.current_month.total_spent).toBe(1002)
  expect(summary.current_month.moved_to_savings).toBe(1)
})

it('keeps the requested spending period separate from older cycle history and savings', async () => {
  const tx = (transaction_date: string, category_id: string, amount: number) => ({
    id: transaction_date, transaction_date, category_id, amount, type: 'expense',
  })
  const summary = await buildSummary(fakeSupabase({
    finance_categories: [
      { id: 'a', name: 'Annual', billing_cycle: 'annual' },
      { id: 'q', name: 'Quarterly', billing_cycle: 'quarterly' },
    ],
    finance_budgets: [
      { category_id: 'a', amount: 100 },
      { category_id: 'q', amount: 100 },
      { category_id: 's', amount: 100, budget_type: 'savings' },
    ],
    finance_transactions: [
      tx('2026-01-01', 'a', 800),
      tx('2026-09-01', 'q', 500),
      tx('2026-10-01', 'q', 50),
      tx('2026-11-01', 'a', 70),
      tx('2026-12-01', 'a', 30),
      tx('2026-12-02', 'q', 90),
      tx('2026-12-03', 's', 110),
    ],
  }), { now, west: false, months: 2 })
  expect(summary.spending.by_month).toEqual([{ month: '2026-11', total: 70 }, { month: '2026-12', total: 230 }])
  expect(summary.current_month).toMatchObject({ total_spent: 120, moved_to_savings: 110 })
  expect(summary.current_month.budget_vs_actual).toMatchObject([
    { category_id: 'a', cycle_window_spent: 900 },
    { category_id: 'q', cycle_window_spent: 140 },
  ])
})

// Optional CPU harness. Preordered fixture pages keep database sorting and
// network out of the measurement. No fertility or baby tags in this fixture.
if (process.env.BENCH_SUMMARY_CPU) it('profiles the summary builder', async () => {
  const length = Number(process.env.BENCH_SUMMARY_CPU)
  const transactions = Array.from({ length }, (_, i) => {
    const date = addDaysKey('2026-12-26', -Math.floor(i * 209 / length))
    return {
      id: String(i).padStart(5, '0'),
      transaction_date: date,
      created_at: date + 'T12:' + String((i * 11) % 60).padStart(2, '0') + ':00Z',
      type: i % 90 ? 'expense' : 'income',
      owner: i % 2 ? 'Bernardo' : 'laura',
      category_id: String(i % 30),
      amount_mxn: i % 90 ? 10 + (i % 500) : 120000,
      merchant: 'Store ' + i % 27,
      tags: i % 7 ? [] : ['auto-msi'],
    }
  })
  const tables = {
    finance_transactions: transactions,
    finance_categories: Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: 'C' + i, billing_cycle: i % 6 ? 'monthly' : 'quarterly' })),
    finance_budgets: Array.from({ length: 25 }, (_, i) => ({ category_id: String(i), amount: 12000, budget_type: i % 3 ? 'wants' : 'needs' })),
  }
  const client = {
    from(table: keyof typeof tables) {
      let data = tables[table] ?? []
      const query = new Proxy({}, {
        get(_target, prop) {
          if (prop === 'then') return (resolve: (value: unknown) => void) => resolve({ data, error: null })
          if (prop === 'contains') return () => { data = []; return query }
          if (prop === 'range') return (start: number, end: number) => { data = data.slice(start, end + 1); return query }
          return () => query
        },
      })
      return query
    },
  } as unknown as SupabaseClient
  const run = () => buildSummary(client, { now, west: false })
  for (let i = 0; i < 25; i++) await run()
  const session = new Session()
  session.connect()
  try {
    await session.post('Profiler.enable')
    await session.post('Profiler.start')
    let result
    const times = []
    for (let i = 0; i < 251; i++) {
      const start = performance.now()
      result = await run()
      times.push(performance.now() - start)
    }
    const { profile } = await session.post('Profiler.stop')
    console.log('ms', times.sort((a, b) => a - b)[125], createHash('sha256').update(JSON.stringify(result)).digest('hex'))
    console.log(profile.nodes.sort((a, b) => (b.hitCount ?? 0) - (a.hitCount ?? 0)).slice(0, 15)
      .map(({ callFrame: f, hitCount }) => [f.url.split('/').at(-1), f.functionName, f.lineNumber, hitCount]))
  } finally {
    session.disconnect()
  }
}, 60000)
