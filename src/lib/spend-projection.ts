import { median } from '@/lib/household-metrics'

// Month-end spend estimate per budget category.
//
// The projection used to read only within-month signals: daily pace for
// variable categories, the full budget for fixed ones. That made it blind to
// what actually happens month after month — Subscriptions billed $300 for three
// straight months while the forecast kept adding the untouched $1,500 of its
// stale $1,800 budget, and a quiet month in Dining Out was projected as if the
// household had no history of quiet months.
//
// Every rule here answers one question: how much more lands between today and
// month end? A budget is a plan; history is a measurement. When they disagree,
// history breaks the tie.

export type CategoryHistory = {
  /** Totals for complete months only (current month excluded), oldest first. */
  monthTotals: number[]
  /** Median of the most recent HISTORY_WINDOW_MONTHS — the forecasting signal. */
  median: number
  monthsObserved: number
  /** Complete months whose total exceeded the current budget, across the series. */
  timesOverBudget: number
}

/** Complete months required before history is trusted over the budget. */
export const MIN_HISTORY_MONTHS = 3

/**
 * Months the forecasting median is taken over. Deliberately short: this
 * household cancelled two subscriptions in March, and a six-month median kept
 * those dead charges in the forecast for months. A median (not a mean) over the
 * recent window still absorbs a single outlier.
 */
export const HISTORY_WINDOW_MONTHS = 3

/**
 * Weight on this month's own rate when blending with the historical rate.
 * Majority weight: current behaviour leads, history damps a single odd month.
 */
export const THIS_MONTH_WEIGHT = 0.6

/** Days over which this month's pace phases in (from 0 to its full weight). */
export const PACE_RAMP_DAYS = 14

/**
 * One-off charges are counted once, never trended. On 2026-10-07 an $11,100
 * gym payment in "Other" (typical month ≈ $2,500) was read as daily spending
 * and projected the category to $41,802, wiping ~$28k off projected savings.
 * A single charge counts as a lump when it is at least LUMP_FLOOR_MXN and at
 * least LUMP_SHARE_OF_TYPICAL of the category's typical month.
 */
export const LUMP_FLOOR_MXN = 2_500
export const LUMP_SHARE_OF_TYPICAL = 0.5

export function lumpThreshold(typicalMonth: number): number {
  return Math.max(LUMP_FLOOR_MXN, typicalMonth * LUMP_SHARE_OF_TYPICAL)
}

/** Sum of the charges large enough to be one-offs for a category with this typical month. */
export function lumpSum(amounts: number[], typicalMonth: number): number {
  const threshold = lumpThreshold(typicalMonth)
  return amounts.filter(amount => amount >= threshold).reduce((sum, amount) => sum + amount, 0)
}

export function summarizeCategoryHistory(monthTotals: number[], budget = 0): CategoryHistory {
  const recent = monthTotals.slice(-HISTORY_WINDOW_MONTHS)
  return {
    monthTotals,
    median: Math.round(median(recent)),
    monthsObserved: monthTotals.length,
    timesOverBudget: budget > 0 ? monthTotals.filter(total => total > budget).length : 0,
  }
}

export type ProjectionBasis =
  | 'posted-only'
  | 'history-median'
  | 'budget'
  | 'pace'
  | 'pace-blended-with-budget'
  | 'pace-blended-with-history'

export type CategoryProjection = {
  projected: number
  expectedRemaining: number
  basis: ProjectionBasis
}

export function projectCategoryMonthEnd({
  spent,
  budget,
  isFixed,
  isNonMonthly,
  dayOfMonth,
  daysInMonth,
  history,
  lumpSpent = 0,
}: {
  spent: number
  budget: number
  isFixed: boolean
  isNonMonthly: boolean
  dayOfMonth: number
  daysInMonth: number
  history?: CategoryHistory | null
  /** Part of `spent` made of one-off charges (see lumpSum) — counted once, not trended. */
  lumpSpent?: number
}): CategoryProjection {
  const spentRounded = Math.round(spent)
  const trustHistory = !!history && history.monthsObserved >= MIN_HISTORY_MONTHS

  // Money already spent is the floor — a projection can never undercut it.
  const finish = (projected: number, basis: ProjectionBasis): CategoryProjection => {
    const clamped = Math.max(spentRounded, Math.round(projected))
    return { projected: clamped, expectedRemaining: clamped - spentRounded, basis }
  }

  // Bimonthly/annual bills aren't linear spending and may not bill at all this
  // month — count only what actually posted.
  if (isNonMonthly) return finish(spent, 'posted-only')

  // Fixed: the charge is scheduled, so expect it even before it posts — but
  // never more than history says actually lands. This is what stops a stale
  // budget from inventing spending that hasn't happened in months.
  if (isFixed) {
    return trustHistory
      ? finish(Math.min(budget, history.median), 'history-median')
      : finish(budget, 'budget')
  }

  // Variable: blend this month's pace with a baseline (the category's own
  // history, else its budget). This month's say grows gradually over the
  // first PACE_RAMP_DAYS — a week of spending is weak evidence, and a hard
  // switch on day 7 once moved projected savings by ~$55k overnight
  // (2026-12-07, a heavy first week). Blending cuts both ways: a quiet month
  // projects lower, a category the household reliably overspends higher.
  const ramp = Math.min(1, Math.max(0, dayOfMonth) / PACE_RAMP_DAYS)
  const routineSpent = Math.max(0, spent - lumpSpent)
  const thisMonthRate = dayOfMonth > 0 ? routineSpent / dayOfMonth : 0
  const baselineRate = daysInMonth > 0 ? (trustHistory ? history.median : budget) / daysInMonth : 0
  const weight = (trustHistory ? THIS_MONTH_WEIGHT : 1) * ramp
  const rate = weight * thisMonthRate + (1 - weight) * baselineRate
  const remainingDays = Math.max(0, daysInMonth - dayOfMonth)

  return finish(
    spent + remainingDays * rate,
    trustHistory ? 'pace-blended-with-history' : 'pace-blended-with-budget',
  )
}
