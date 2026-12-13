// Shared by the browser and Mona's Node worker. A payoff and a handover are
// independent events. The developer still owns the contractual delivery date.
import { archivedRates, type MortgageRates } from './mortgage-rates.ts'
import type { NetWorthSnapshotRow } from './net-worth-rows'
import type { WestProjection } from './server/west'
import { paymentFactor, simulateFamily, validOverrides, type HouseholdBase, type Overrides } from './family-decision.ts'

export const payoffMonth = '2027-10'
export const payoffId = 'west-payoff-' + payoffMonth
export const terms = [5, 10, 15, 20] as const
export const payoffFields = [
  'payoff',
  'liquid',
  'separateReserve',
  'additional',
  'closing',
  'furniture',
  'babyBills',
  'extraMonthly',
  'retirementBudget',
  'rate',
  'cat',
  'fee',
  'insurance',
  'term',
  'maxLoan',
] as const
export type PayoffField = (typeof payoffFields)[number]
export type PayoffInputs = Partial<Record<PayoffField, number>>
export type PayoffRecord = { inputs: PayoffInputs; date: string; verified: boolean }

export function validPayoff(inputs: unknown): inputs is PayoffInputs {
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return false
  return Object.entries(inputs).every(([k, value]) => {
    if (!payoffFields.some((field) => field === k) || !Number.isFinite(value) || value < 0) return false
    if (k === 'term') return terms.some((years) => years === value)
    if (k === 'additional') return value <= 1e10
    if (k === 'payoff' || k === 'maxLoan') return value > 0 && value <= 1e10
    return validOverrides({ [k]: value })
  })
}

// Cash and offers are point-in-time observations. Do not freeze the user's
// net redemption or bank terms forever when an assumption is saved.
export function currentPayoffInputs(asOf: string, saved?: PayoffRecord) {
  const fields = { ...saved?.inputs }
  if (saved && saved.date.slice(0, 7) !== asOf.slice(0, 7)) {
    for (const field of [
      'payoff',
      'liquid',
      'separateReserve',
      'additional',
      'rate',
      'fee',
      'insurance',
      'cat',
      'term',
      'maxLoan',
    ] as const)
      delete fields[field]
  }
  return fields
}

export function payoffMarket(
  west: WestProjection,
  history?: { snapshots?: NetWorthSnapshotRow[] } | null,
  rates?: MortgageRates | null,
) {
  const snapshots = new Map<string, { day: string; netWorth: number; fixed: number | null }>()
  for (const row of history?.snapshots ?? []) {
    if (!row.snapshot_date || row.snapshot_date > west.as_of || !Number.isFinite(row.net_worth)) continue
    const month = row.snapshot_date.slice(0, 7)
    if ((snapshots.get(month)?.day ?? '') < row.snapshot_date)
      snapshots.set(month, {
        day: row.snapshot_date,
        netWorth: row.net_worth,
        fixed: row.fixed_income_amount ?? null,
      })
  }
  const net = west.assumptions?.investment_return_basis === 'gbm-net' ? west.assumptions.investment_return : null
  const recent = (west.behavioral?.monthly_net_savings_history ?? [])
    .filter((row) => row.month < west.as_of.slice(0, 7) && Number.isFinite(row.net))
    .slice(-3)
  return {
    lowestNet: recent.length >= 2 ? Math.min(...recent.map((row) => row.net)) : null,
    history: [...snapshots.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-6),
    gbmNet: net != null && Number.isFinite(net) && net > 0 && net < 0.3 ? net : null,
    rates:
      rates?.month && rates.month <= west.as_of.slice(0, 7) && rates.rate > 0 && rates.rate < 50
        ? rates
        : archivedRates,
  }
}
export type PayoffMarket = ReturnType<typeof payoffMarket>

export function westPayoff(base: HouseholdBase, family: Overrides = {}, saved?: PayoffRecord, market?: PayoffMarket) {
  const edits = currentPayoffInputs(base.asOf, saved)
  if (!validPayoff(edits) || !validOverrides(family)) return null
  const now = base.asOf.slice(0, 7)
  if (now > payoffMonth) return { phase: 'past' as const }
  const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7))
  const months = index(payoffMonth) - index(now)
  if (months < 0 || months > base.months || !Number.isInteger(months)) return null
  // No October receipts or scheduled payments credited before the payoff.
  const fullMonths = Math.max(0, months - 1)
  const payments = base.payments.slice(0, fullMonths)
  if (payments.length !== fullMonths || payments.some((n) => !Number.isFinite(n) || n < 0)) return null
  const pendingNow = months > 0 && base.balloonMonth === now && base.pendingBalloon ? base.balloonAmount : 0
  const scheduled = payments.reduce((sum, n) => sum + n, pendingNow)
  // The historical surplus already includes ordinary instalments. A one-off
  // balloon is excluded from that surplus, so it also has to come out of cash.
  const balloon =
    base.balloonMonth && base.balloonMonth > now && base.balloonMonth < payoffMonth ? base.balloonAmount : pendingNow
  if (!Number.isFinite(balloon) || balloon < 0 || balloon > scheduled) return null
  const due = edits.payoff ?? base.dueNow - scheduled
  if (!Number.isFinite(due) || due <= 0) return null
  const { payoff, additional = 0, term, maxLoan, ...changes } = edits
  // Only household budgeting assumptions follow the family plan. December-only
  // proceeds, a sample loan, seller discount and bank terms never carry over.
  const shared = { ...base.defaults, ...family }
  const defaults = {
    ...shared,
    liquid: base.defaults.liquid,
    separateReserve: 0,
    otherAtDelivery: additional,
    rate: market?.rates.rate ?? base.defaults.rate,
    cat: 0,
    insurance: 0,
    fee: 0,
    discount: 0,
    loan: 0,
    ...changes,
  }
  const horizon = { ...base, due, months, payments }
  function screen(
    retirementBudget = defaults.retirementBudget,
    furniture = defaults.furniture,
    growth = 0,
    years = term,
  ) {
    const values = {
      ...defaults,
      otherAtDelivery: additional + growth,
      furniture,
      ...(retirementBudget == null ? {} : { retirementBudget }),
    }
    const plan = simulateFamily(horizon, values, balloon)
    if (!plan) return null
    const options = plan.terms.map((row) => ({
      ...row,
      eligible: row.fits && (!years || row.years === years) && (maxLoan == null || row.loan <= maxLoan),
    }))
    // Compare lifetime interest, upfront fee and recurring charges. Prefer
    // the shorter commitment when the estimated costs tie.
    const choice =
      plan.path === 'mortgage'
        ? options.filter((row) => row.eligible).sort((a, b) => a.cost - b.cost || a.years - b.years)[0]
        : undefined
    const action = plan.path === 'cash' ? 'cash' : choice ? 'borrow' : 'wait'
    const payment = choice?.payment ?? 0
    const reserve = choice?.reserve ?? plan.floor
    return {
      action,
      reason: plan.path,
      options,
      choice,
      reserve,
      saved: plan.saved,
      cashMargin: plan.cashMargin,
      available: plan.available,
      cashTowardPrice: due - (choice?.loan ?? 0),
      stressLeft: plan.stressed - payment,
      monthlyLeft: plan.monthly - payment,
      buffer: plan.buffer,
      school: plan.school,
      retirement: plan.retirement,
      retirementNeeded: plan.retirementNeeded,
      furniture,
      monthlyBeforeLoan: plan.monthly,
    } as const
  }
  const original = screen()
  if (!original) return null
  let plan = original
  // A temporary alternative can only change example targets. Never silently
  // reduce a saved household commitment or cut anything in the decision month.
  if (months > 0 && original.action === 'wait') {
    const furniture = edits.furniture ?? family.furniture ?? 0
    const deferred = screen(defaults.retirementBudget, furniture)
    if (deferred && deferred.action !== 'wait') plan = deferred
    else if (defaults.retirementBudget == null) {
      // Only when the example targets fail, find the lowest-cost feasible
      // path first. Then restore as much of the extra transfer as that path
      // allows. Maximizing the transfer first can force decades of interest.
      const lean = screen(0, furniture)
      let low = 0
      let high = Math.floor(original.retirement)
      while (lean && lean.action !== 'wait' && low <= high) {
        const mid = Math.floor((low + high) / 2)
        const candidate = screen(mid, furniture, 0, lean.choice?.years)
        if (candidate?.action === lean.action) {
          plan = candidate
          low = mid + 1
        } else high = mid - 1
      }
      // Restore the full comparison table for the chosen budget.
      if (plan !== original) plan = screen(plan.retirement, plan.furniture) ?? plan
    }
  }
  // Forecast liquid funds separately from what the household can commit.
  // Never compound planned transfers, outside reserves or manual cash quotes.
  function forecast(budget: typeof plan) {
    const heldBack = Math.max(0, budget.reserve - defaults.separateReserve)
    const fee = ((budget.choice?.loan ?? 0) * defaults.fee) / 100
    const investable = Math.max(0, budget.available - additional - Math.max(0, budget.saved) - heldBack - fee)
    const growth =
      market?.gbmNet && fullMonths && edits.liquid == null
        ? Math.floor(investable * Math.expm1((Math.log1p(market.gbmNet) * fullMonths) / 12))
        : 0
    const net = defaults.monthlyNet - defaults.spending
    const slower =
      market?.lowestNet != null && fullMonths > 0 && net > market.lowestNet
        ? Math.ceil((net - market.lowestNet) * fullMonths)
        : 0
    return {
      afterCosts: budget.available + growth,
      growth,
      heldBack,
      fee,
      withoutGrowth: budget.available,
      forPrice: Math.floor(budget.available - heldBack - fee),
      slowerPace: slower ? budget.available - slower : null,
    }
  }
  const cash = forecast(plan)
  const selected = plan.choice
  const longer =
    selected && !term
      ? plan.options.find((row) => row.eligible && row.years > selected.years && row.cost > selected.cost)
      : undefined
  const { growth } = cash
  const expected = growth > 0 ? screen(plan.retirement, plan.furniture, growth) : null
  const reference = plan.choice ?? plan.options.find((row) => row.years === (term ?? 20))
  const examples = reference?.loan
    ? [...new Set([8, 9, market?.rates.rate ?? archivedRates.rate, defaults.rate])]
        .sort((a, b) => a - b)
        .map((rate) => {
          const payment = Math.ceil(reference.loan * paymentFactor(rate, reference.years) + defaults.insurance)
          return { rate, payment, loan: reference.loan, years: reference.years }
        })
    : []
  const latest = market?.history.at(-1)
  const prior = market?.history.at(-2)
  const wealthDelta = latest && prior ? latest.netWorth - prior.netWorth : null
  const loanShare = latest && latest.netWorth > 0 && plan.choice ? plan.choice.loan / latest.netWorth : null
  const missing: string[] = []

  if (payoff == null) missing.push('written payoff amount')
  if (edits.liquid == null) missing.push('net liquid cash')
  if (edits.closing == null) missing.push('closing costs')
  if (
    plan.action === 'borrow' &&
    [term, maxLoan, edits.rate, edits.cat, edits.fee, edits.insurance].some((n) => n == null)
  )
    missing.push('complete October mortgage offer')
  const confirmed = saved?.verified && saved.date === base.asOf
  if (months === 0 && !confirmed) missing.push('today’s checks')
  const phase = months === 0 ? ('decision' as const) : ('planning' as const)
  const verdict = phase === 'decision' && missing.length ? 'wait' : plan.action
  return {
    phase,
    verdict,
    month: payoffMonth,
    delivery: base.delivery,
    asOf: base.asOf,
    fullMonths,
    due,
    scheduled,
    balloon,
    pendingNow,
    comparison:
      longer && plan.choice
        ? {
            years: longer.years,
            savedCost: longer.cost - plan.choice.cost,
            extraMonthly: plan.choice.payment - longer.payment,
          }
        : null,
    forecast: cash,
    unchanged: plan !== original ? forecast(original) : null,
    dueNow: base.dueNow,
    missing,
    term,
    maxLoan,
    market,
    wealthDelta,
    loanShare,
    examples,
    entered: edits,
    growthScenario: expected
      ? {
          growth,
          action: expected.action,
          loan: expected.choice?.loan,
          years: expected.choice?.years,
          payment: expected.choice?.payment,
        }
      : null,
    values: defaults,
    plan,
    adjusted: plan !== original,
    plannedFurniture: original.furniture,
    plannedRetirement: original.retirement,
    beforeSchoolMonths: Math.min(fullMonths, base.schoolDelay),
    cashExtraPerMonth: fullMonths ? Math.max(0, Math.ceil(-plan.cashMargin / fullMonths)) : null,
  }
}
export type PayoffPlan = Exclude<ReturnType<typeof westPayoff>, null | { phase: 'past' }>
