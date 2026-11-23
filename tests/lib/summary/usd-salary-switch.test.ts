// @vitest-environment node
/**
 * The Dec 2026 salary switch: 'Nexaminds Salary' (120k MXN) ends Nov 30 and
 * 'Nexaminds Salary (USD)' (US$7,500) starts Dec 1. November's numbers must
 * not move at all (the Aug 2026 bug counted an edited amount as still to come);
 * December expects 7,500 × the live rate instead of 120k.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSummary } from '@/lib/server/summary'
import { fakeSupabase } from './fake-supabase'

const fx = vi.hoisted(() => ({ rate: 18.44 as number | null, calls: 0 }))
vi.mock('@/lib/crypto-prices', () => ({ fetchCryptoPrices: async () => null }))
vi.mock('@/lib/stock-prices', () => ({
  fetchUsdMxn: async () => { fx.calls++; return fx.rate ? { rate: fx.rate, source: 'yahoo' } : null },
}))

const RATE = 18.44
const USD_MXN = 7500 * RATE // 138,300

let seq = 0
const tx = (date: string, amount: number, merchant: string, extra: Record<string, unknown> = {}) =>
  ({ id: `t${String(++seq).padStart(4, '0')}`, transaction_date: date, type: 'expense', amount_mxn: amount, amount, currency: 'MXN', category_id: 'groc', merchant, tags: [], owner: 'Bernardo', created_at: `${date}T12:00:00Z`, ...extra })
const income = (date: string, amount: number, merchant: string, extra: Record<string, unknown> = {}) =>
  ({ ...tx(date, amount, merchant, extra), type: 'income', category_id: 'salary', tags: ['auto-income', 'recurring-income'], source: 'recurring_income' })

const payroll = (month: string) => [
  income(`${month}-01`, 120000, 'Nexaminds Salary'),
  income(`${month}-01`, 74800, 'Laura Salary', { owner: 'Laura' }),
  income(`${month}-01`, 21600, 'Freelance'),
]

const RECURRING_INCOME = [
  { id: 'mxn', name: 'Nexaminds Salary', amount: 120000, owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, start_date: null, end_date: '2026-11-30', currency: 'MXN' },
  { id: 'usd', name: 'Nexaminds Salary (USD)', amount: 7500, owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, start_date: '2026-12-01', end_date: null, currency: 'USD' },
  { id: 'laura', name: 'Laura Salary', amount: 74800, owner: 'laura', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, start_date: null },
  { id: 'free', name: 'Freelance', amount: 21600, owner: 'bernardo', category: 'freelance', recurrence: 'monthly', day_of_month: 1, active: true, start_date: '2026-09-01' },
]

function tables(extra: Array<Record<string, unknown>> = [], recurringIncome: Array<Record<string, unknown>> = RECURRING_INCOME) {
  seq = 0
  const transactions = []
  for (const month of ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) {
    transactions.push(...payroll(month), tx(`${month}-10`, 60000, 'Soriana'))
  }
  return {
    finance_transactions: [...transactions, ...extra],
    finance_categories: [{ id: 'groc', name: 'Groceries', icon: '🛒' }, { id: 'salary', name: 'Salary', icon: '💰' }],
    finance_budgets: [],
    finance_recurring: [],
    finance_installments: [],
    finance_debts: [],
    finance_emergency_fund: [],
    finance_goals: [
      { id: 'g1', name: 'Savings 2027', target_amount: 2000000, current_amount: 0, target_date: '2027-12-31', monthly_contribution: 0, goal_type: 'savings', owner: 'Bernardo', scope: 'shared', is_completed: false },
    ],
    finance_income_sources: [],
    finance_recurring_income: recurringIncome,
    finance_crypto_holdings: [],
  }
}

const NOV_23 = new Date('2026-11-23T18:00:00Z')
const DEC_2 = new Date('2026-12-02T18:00:00Z')
const build = (now: Date, t = tables()) => buildSummary(fakeSupabase(t), { now, west: false })

beforeEach(() => { fx.rate = RATE; fx.calls = 0 })

describe('the November → December salary switch', () => {
  it('November is exactly what the pre-switch rows give: 120k posted, nothing extra still scheduled', async () => {
    const before = await build(NOV_23, tables([], RECURRING_INCOME.filter(r => r.id !== 'usd').map(r => r.id === 'mxn' ? { ...r, end_date: null } : r)))
    const after = await build(NOV_23)
    expect(after.month_projection).toMatchObject({ expected_income: 216400, income_received: 216400, income_still_scheduled: 0 })
    // Every income-derived number matches the summary without the switch rows.
    expect(after.month_projection).toEqual(before.month_projection)
    expect(after.cash_flow).toEqual(before.cash_flow)
    expect(after.income.configured_monthly).toBe(216400)
    expect(after.income.total_monthly).toBe(before.income.total_monthly)
    expect(after.income.recurring.map(r => r.name)).toEqual(['Nexaminds Salary', 'Laura Salary', 'Freelance'])
    // The USD row is future income, in MXN at the live rate.
    expect(after.income.future_recurring).toEqual([expect.objectContaining({ name: 'Nexaminds Salary (USD)', monthly_amount: USD_MXN, currency: 'USD', amount_usd: 7500, start_date: '2026-12-01' })])
    // Upcoming: December pays the USD salary, never the ended 120k.
    const upcomingIncome = (after.upcoming ?? []).filter(u => u.kind === 'income')
    expect(upcomingIncome.find(u => u.label === 'Nexaminds Salary (USD)')).toMatchObject({ date: '2026-12-01', amount: USD_MXN })
    expect(upcomingIncome.some(u => u.label === 'Nexaminds Salary')).toBe(false)
  })

  it('the year-end plan adds only the raise (USD − 120k) from December, not a second salary', async () => {
    const before = await build(NOV_23, tables([], RECURRING_INCOME.filter(r => r.id !== 'usd').map(r => r.id === 'mxn' ? { ...r, end_date: null } : r)))
    const after = await build(NOV_23)
    const extraMonths = Number(before.year_end_goal_plan.months_remaining) - 1 // December onwards
    expect(extraMonths).toBeGreaterThan(0)
    expect(Number(after.year_end_goal_plan.projected_free_cash_by_december) - Number(before.year_end_goal_plan.projected_free_cash_by_december))
      .toBe(Math.round(USD_MXN - 120000) * extraMonths)
  })

  it('December expects 7,500 × the live rate instead of 120k before payroll posts', async () => {
    const s = await build(DEC_2)
    expect(s.income.recurring.map(r => r.name)).toEqual(['Nexaminds Salary (USD)', 'Laura Salary', 'Freelance'])
    expect(s.month_projection).toMatchObject({ income_received: 0, expected_income: USD_MXN + 74800 + 21600, income_still_scheduled: USD_MXN + 74800 + 21600 })
    expect(s.income.configured_monthly).toBe(USD_MXN + 74800 + 21600)
    expect(s.cash_flow.monthly_income).toBe(USD_MXN + 74800 + 21600)
  })

  it('December after the processor posts: the USD post counts at its amount_mxn, nothing double-counted', async () => {
    const posted = [
      income('2026-12-01', 7500, 'Nexaminds Salary (USD)', { currency: 'USD', amount_mxn: 138150 }), // posted at 18.42
      income('2026-12-01', 74800, 'Laura Salary', { owner: 'Laura' }),
      income('2026-12-01', 21600, 'Freelance'),
    ]
    const s = await build(DEC_2, tables(posted))
    expect(s.month_projection).toMatchObject({ income_received: 138150 + 74800 + 21600, expected_income: 138150 + 74800 + 21600, income_still_scheduled: 0 })
    expect(s.income.current_month_actual).toBe(138150 + 74800 + 21600)
  })

  it('fetches no exchange rate when no row is in USD', async () => {
    await build(NOV_23, tables([], RECURRING_INCOME.filter(r => r.id !== 'usd')))
    expect(fx.calls).toBe(0)
  })
})
