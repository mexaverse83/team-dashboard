import { describe, expect, it } from 'vitest'
import { projectMonthSpend, projectUnbudgeted } from '@/lib/summary/projection'

const tx = (category_id: string, transaction_date: string, amount: number, tags: string[] | null = null) =>
  ({ id: `${category_id}-${transaction_date}-${amount}`, type: 'expense', category_id, transaction_date, amount, amount_mxn: amount, tags })

const dec7 = { month: '2026-12', dayOfMonth: 7, daysInMonth: 31 }

describe('categories without a budget are never extrapolated', () => {
  it('a heavy shopping week counts at actuals when it already beats the usual month', () => {
    const history = [tx('shop', '2026-10-12', 4_000), tx('shop', '2026-11-20', 30_000)]
    const current = [tx('shop', '2026-12-02', 1_800), tx('shop', '2026-12-04', 2_200), tx('shop', '2026-12-06', 7_000)]
    // Usual month (median of Sep 0, Oct 4,000, Nov 30,000) = 4,000; already spent 11,000.
    expect(projectUnbudgeted({ currentMonthTxs: current, historyTxs: history, ...dec7 })).toBe(11_000)
  })

  it('a regular bill that has not posted yet is still expected, shrinking with the days left', () => {
    const history = ['2026-09', '2026-10', '2026-11'].map(m => tx('health', `${m}-15`, 3_100))
    // Day 7 of 31: min(3,100 × 24/31, 3,100 − 0) = 2,400.
    expect(projectUnbudgeted({ currentMonthTxs: [], historyTxs: history, ...dec7 })).toBe(2_400)
    expect(projectUnbudgeted({ currentMonthTxs: [], historyTxs: history, month: '2026-12', dayOfMonth: 31, daysInMonth: 31 })).toBe(0)
  })

  it('a rare category reserves nothing once it is spent', () => {
    expect(projectUnbudgeted({ currentMonthTxs: [tx('gifts', '2026-12-03', 2_500)], historyTxs: [], ...dec7 })).toBe(2_500)
  })

  it('projectMonthSpend carries planned tags at actuals and adds the unbudgeted projection', () => {
    const out = projectMonthSpend({
      budgetVsActual: [],
      currentMonthTxs: [tx('shop', '2026-12-04', 9_000), tx('shop', '2026-12-05', 3_000, ['baby'])],
      historyTxs: [],
      budgetedCategoryIds: new Set(),
      ...dec7, treatmentDue: 0, babyDue: 500,
    })
    // 9,000 at actuals (no history, never ×31/7) + the 3,000 baby buy once + 500 still owed.
    expect(out.projected_spend).toBe(12_500)
  })
})
