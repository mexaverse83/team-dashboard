import { buildFertilityCutRecommendations, type CutCandidate } from '@/lib/fertility-plan'
import { BABY_PLAN_TAG } from '@/lib/baby-plan'
import { hasTag, txAmount, type TxRow } from '@/lib/summary/history'
import { median } from '@/lib/household-metrics'
import { addMonthsKey } from '@/lib/dates'

type KnownCash = { month: string; amount: number; label: string; posted?: boolean }
import type { BudgetVsActualRow, PlanEvent } from '@/lib/summary/types'
import type { SummaryGoal } from '@/lib/summary/goals'

// Carried at actuals, never trended: plan-driven one-offs, and rows the
// processor posts exactly once a month (a days-elapsed multiplier invents
// repeats that can't happen).
export const UNTRENDED_TAGS = ['fertility', BABY_PLAN_TAG, 'auto-recurring', 'auto-msi']

/** Month-end spend: per-category projections plus unbudgeted spend and still-owed plan events. */
export function projectMonthSpend({
  budgetVsActual, currentMonthTxs, historyTxs = [], budgetedCategoryIds, month, dayOfMonth, daysInMonth, treatmentDue, babyDue,
}: {
  budgetVsActual: BudgetVsActualRow[]
  currentMonthTxs: TxRow[]
  /** Earlier months' expenses (savings moves already dropped): the usual month per unbudgeted category. */
  historyTxs?: TxRow[]
  budgetedCategoryIds: Set<string>
  /** YYYY-MM of the current month. */
  month: string
  dayOfMonth: number
  daysInMonth: number
  treatmentDue: number
  babyDue: number
}) {
  const totalSpent = currentMonthTxs.reduce((s, t) => s + txAmount(t), 0)
  const projectedBudgeted = budgetVsActual.reduce((s, b) => s + b.projected_month_total, 0)
  const unbudgeted = currentMonthTxs.filter(t => !budgetedCategoryIds.has(t.category_id || ''))
  const atActuals = Math.round(unbudgeted.filter(t => hasTag(t, ...UNTRENDED_TAGS)).reduce((s, t) => s + txAmount(t), 0))
  const projectedUnbudgeted = projectUnbudgeted({
    currentMonthTxs: unbudgeted.filter(t => !hasTag(t, ...UNTRENDED_TAGS)),
    historyTxs: historyTxs.filter(t => !budgetedCategoryIds.has(t.category_id || '') && !hasTag(t, ...UNTRENDED_TAGS)),
    month, dayOfMonth, daysInMonth,
  })
  return {
    total_spent: Math.round(totalSpent),
    projected_spend: Math.round(projectedBudgeted + projectedUnbudgeted + atActuals + treatmentDue + babyDue),
  }
}

/**
 * Categories with no budget (Shopping, Gifts, Health…) are often seasonal or
 * lumpy, not daily habits, so they are never extrapolated from this month's
 * pace: a heavy shopping week (Dec 2026) read ×31/7 invented ~$38k of
 * spending. Each category counts what it has spent, plus what is left of its
 * usual month (median of the last 3 complete months) for the days remaining:
 *   spent + min(usual × daysLeft / daysInMonth, max(0, usual − spent)).
 * Spent above the usual month → counted at actuals; a regular bill that
 * hasn't posted yet is still expected, shrinking as the month runs out.
 */
export function projectUnbudgeted({
  currentMonthTxs, historyTxs, month, dayOfMonth, daysInMonth,
}: {
  currentMonthTxs: TxRow[]
  historyTxs: TxRow[]
  month: string
  dayOfMonth: number
  daysInMonth: number
}): number {
  const key = (t: TxRow) => t.category_id || ''
  const spentBy = new Map<string, number>()
  for (const t of currentMonthTxs) spentBy.set(key(t), (spentBy.get(key(t)) || 0) + txAmount(t))
  const months = [-3, -2, -1].map(i => addMonthsKey(month, i))
  const historyBy = new Map<string, Map<string, number>>()
  for (const t of historyTxs) {
    const m = String(t.transaction_date || '').slice(0, 7)
    if (!months.includes(m)) continue
    const byMonth = historyBy.get(key(t)) ?? new Map(months.map(x => [x, 0]))
    byMonth.set(m, (byMonth.get(m) || 0) + txAmount(t))
    historyBy.set(key(t), byMonth)
  }
  const daysLeft = Math.max(0, daysInMonth - dayOfMonth)
  let total = 0
  for (const category of new Set([...spentBy.keys(), ...historyBy.keys()])) {
    const spent = spentBy.get(category) || 0
    const usual = median([...(historyBy.get(category)?.values() ?? [])])
    const remaining = daysInMonth > 0 ? Math.min(usual * daysLeft / daysInMonth, Math.max(0, usual - spent)) : 0
    total += spent + remaining
  }
  return Math.round(total)
}

/**
 * Routine spend in categories with no budget row that are not everyday ones
 * (Health, Uncategorized…): `typical` is the median of the last 3 complete
 * months, `spent` what has posted this month. Planned tags are out (they sit
 * at actuals or are scheduled elsewhere); the caller drops savings moves.
 * The widget's daily plan reserves typical − spent, prorated by the days
 * left; `spent_today` lets a Health bill landing mid-day not shrink the day's
 * allowance.
 */
export function unbudgetedRoutine({
  historyTxs, currentMonthTxs, budgetedCategoryIds, isEveryday, month, today,
}: {
  historyTxs: TxRow[]
  currentMonthTxs: TxRow[]
  budgetedCategoryIds: Set<string>
  isEveryday: (categoryId: string | null | undefined) => boolean
  month: string
  /** YYYY-MM-DD (Mexico City): splits out what posted today. */
  today?: string
}) {
  const counts = (t: TxRow) => !budgetedCategoryIds.has(t.category_id || '') && !isEveryday(t.category_id) && !hasTag(t, ...UNTRENDED_TAGS)
  const byMonth = new Map([-3, -2, -1].map(i => [addMonthsKey(month, i), 0]))
  for (const t of historyTxs) {
    const m = String(t.transaction_date || '').slice(0, 7)
    if (byMonth.has(m) && counts(t)) byMonth.set(m, (byMonth.get(m) || 0) + txAmount(t))
  }
  const posted = currentMonthTxs.filter(counts)
  return {
    typical: Math.round(median([...byMonth.values()])),
    spent: Math.round(posted.reduce((s, t) => s + txAmount(t), 0)),
    spent_today: Math.round(posted.filter(t => !!today && String(t.transaction_date || '').slice(0, 10) === today).reduce((s, t) => s + txAmount(t), 0)),
  }
}

/**
 * Can the household reach its goals by the end of their target year? This
 * month contributes its projected savings; each later month the median clean
 * net of the last 3 complete months (plus income that starts later), minus
 * known lumps (WEST balloon) and baby events, plus once-a-year income
 * (aguinaldo) in the window. A lump or inflow dated THIS month counts until
 * it posts (then it's inside projectedSavings). Goals past their
 * date and crypto goals are out; the finished fertility plan adds nothing.
 */
export function buildYearEndPlan({
  goals, targetYear, month, projectedSavings, runRate, futureIncome, babyEvents, babyRoutine = 0, knownLumps, knownInflows = [], wantsBudgets,
}: {
  /** Monthly baby spend already reflected in the run rate. */
  babyRoutine?: number
  goals: SummaryGoal[]
  targetYear: number
  month: string
  projectedSavings: number
  runRate: number
  futureIncome: Array<{ start_date: string; monthly_amount: number }>
  babyEvents: PlanEvent[]
  knownLumps: KnownCash[]
  /** Once-a-year income the run rate can't see yet (aguinaldo). */
  knownInflows?: KnownCash[]
  wantsBudgets: CutCandidate[]
}) {
  const yearEnd = `${targetYear}-12`
  const inScope = goals.filter(g => !g.is_crypto && !g.overdue && (g.target_date || '').slice(0, 4) <= String(targetYear))
  const targetAmount = inScope.reduce((s, g) => s + g.target, 0)
  const saved = inScope.reduce((s, g) => s + g.current, 0)
  const goalRemaining = Math.max(0, Math.round(targetAmount - saved))
  // This month's event is already inside projectedSavings, and routine
  // prenatal spend is inside the run rate — only the excess of later events
  // (gear, the birth) is new money.
  const babyRemaining = Math.round(babyEvents
    .filter(e => e.month > month && e.month <= yearEnd)
    .reduce((s, e) => s + Math.max(0, e.amount - babyRoutine), 0))
  const ahead = (l: KnownCash) => (l.month > month || (l.month === month && !l.posted)) && l.month <= yearEnd
  const strip = ({ month, amount, label }: KnownCash) => ({ month, amount, label })
  const lumps = knownLumps.filter(ahead).map(strip)
  const inflows = knownInflows.filter(ahead).map(strip)
  const [y, m] = month.split('-').map(Number)
  const monthsRemaining = Math.max(1, (targetYear - y) * 12 + (12 - m) + 1)

  let projectedFreeCash = Math.max(0, projectedSavings)
  for (let i = 1; i < monthsRemaining; i++) {
    const index = y * 12 + (m - 1) + i
    const start = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`
    const extra = futureIncome.filter(r => r.start_date <= start).reduce((s, r) => s + r.monthly_amount, 0)
    projectedFreeCash += Math.max(0, runRate + extra)
  }
  projectedFreeCash += inflows.reduce((s, l) => s + l.amount, 0) - lumps.reduce((s, l) => s + l.amount, 0)
  projectedFreeCash = Math.round(projectedFreeCash)

  const totalNeeded = goalRemaining + babyRemaining
  const shortfall = Math.max(0, totalNeeded - projectedFreeCash)
  const monthlyExtra = Math.ceil(shortfall / monthsRemaining)
  return {
    target_year: targetYear,
    target_amount: targetAmount,
    current_saved: Math.round(saved),
    goal_remaining: goalRemaining,
    treatment_remaining: 0,
    baby_remaining_this_year: babyRemaining,
    known_lumps: lumps,
    known_inflows: inflows,
    total_needed_by_december: totalNeeded,
    months_remaining: monthsRemaining,
    monthly_free_cash: runRate,
    run_rate_basis: 'median net of the last 3 complete months (windfalls and one-off lumps excluded)',
    current_month_savings: Math.max(0, projectedSavings),
    projected_free_cash_by_december: projectedFreeCash,
    monthly_all_in_needed: Math.ceil(totalNeeded / monthsRemaining),
    shortfall_by_december: shortfall,
    surplus_by_december: Math.max(0, projectedFreeCash - totalNeeded),
    monthly_extra_needed: monthlyExtra,
    on_track: shortfall <= 0,
    recommended_cuts: buildFertilityCutRecommendations(wantsBudgets, monthlyExtra),
  }
}
