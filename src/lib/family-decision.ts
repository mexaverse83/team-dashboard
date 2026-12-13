// Shared by the planner and the home chat worker (Node's native TS loader).
// Keep runtime imports out of this module. Rates are expressed in percentage points.
import type { SummaryResponse } from './summary/types'
import type { WestProjection } from './server/west'

export const mexicoSources = {
  banxico:
    'https://www.banxico.org.mx/publicaciones-y-prensa/agregados-monetarios-y-actividad-financiera/%7BB7207A08-C7CF-38DE-F718-58502D62B902%7D.pdf',
  mortgages: 'https://phpapps.condusef.gob.mx/condusefhipotecario/index.php',
  reserve:
    'https://www.gob.mx/condusef/articulos/fondo-de-emergencia-tu-mejor-aliado-en-los-momentos-dificiles?idiom=es',
  children: 'https://www.cetesdirecto.com/sites/portal/cetesdirectoninos',
  bonds: 'https://www.cetesdirecto.com/sites/portal/invertir-en-cetes',
  retirement: 'https://www.consar.gob.mx/gobmx/aplicativo/calculadora/imss/',
  withdrawals: 'https://www.consar.gob.mx/gobmx/aplicativo/catsar/Principal/TramiteExt.aspx?idTramite=12',
}
export const benchmark = {
  rate: 11.29,
  cat: 13.75,
  period: 'October 2026',
  basis: 'Banxico table 10, simple averages for standard fixed MXN mortgage, 800k over 15 years in CDMX',
}
export const decisionId = 'west-family-v1'
export interface RetirementBalances {
  records: { instrument_type: string; current_balance: number; last_updated?: string | null }[]
}

const limits = {
  liquid: 1e10,
  separateReserve: 1e10,
  otherAtDelivery: 1e10,
  closing: 1e10,
  furniture: 1e10,
  discount: 1e10,
  safeYield: 30,
  babyBills: 1e9,
  extraMonthly: 1e8,
  essentials: 1e8,
  reserveMonths: 24,
  monthlyNet: 1e8,
  spending: 1e8,
  stress: 100,
  bufferPct: 25,
  rate: 50,
  cat: 100,
  fee: 25,
  insurance: 1e7,
  loan: 1e10,
  schoolTarget: 1e10,
  schoolBalance: 1e10,
  schoolReturn: 20,
  schoolMonths: 600,
  retirementSpend: 1e8,
  retirementYears: 60,
  drawYears: 60,
  realReturn: 15,
  retirementBalance: 1e10,
  payroll: 1e8,
  retirementBudget: 1e8,
}
export type Field = keyof typeof limits
export type DecisionInputs = Record<Exclude<Field, 'retirementBudget'>, number> & { retirementBudget?: number }
export type Overrides = Partial<DecisionInputs>
export function validOverrides(x: unknown): x is Overrides {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false
  return Object.entries(x).every(([key, v]) => {
    if (!Object.hasOwn(limits, key) || !Number.isFinite(v) || v > limits[key as Field]) return false
    if (key === 'reserveMonths') return Number.isInteger(v) && v >= 3
    if (['schoolMonths', 'retirementYears', 'drawYears'].includes(key)) return Number.isInteger(v) && v >= 1
    if (['schoolReturn', 'realReturn'].includes(key)) return v >= -10
    return v >= (['monthlyNet', 'essentials', 'spending'].includes(key) ? 1 : 0)
  })
}

export function householdBase(s: SummaryResponse, w: WestProjection, r: RetirementBalances) {
  const ed = s.baby_plan?.education as
    { tec_cost_max: number; start_month: string; target_month: string; monthly_contribution: number } | undefined
  const records = r.records?.filter((a) => a.instrument_type === 'afore')
  const dueNow = w.target - w.current_status?.amount_paid
  const due = w.target - (w.projected_at_delivery?.total_paid ?? NaN)
  const ef = s.emergency_fund
  const cf = s.cash_flow
  const months = w.months_to_delivery
  if (
    !w.as_of ||
    !w.delivery_date ||
    !ed ||
    !records?.length ||
    records.some((a) => !Number.isFinite(a.current_balance) || a.current_balance < 0) ||
    !(dueNow >= due && due > 0) ||
    !Number.isInteger(months) ||
    months < 0 ||
    w.delivery_date < w.as_of ||
    !w.savings_plan?.assumptions?.clean_months_used ||
    !ef ||
    !cf ||
    !w.schedule ||
    !Number.isFinite(ef.target) ||
    !Number.isFinite(ef.current) ||
    !Number.isFinite(cf.discretionary_available)
  )
    return null
  const index = (m: string) => Number(m?.slice(0, 4)) * 12 + Number(m?.slice(5, 7))
  const start = Math.max(index(ed.start_month), index(w.as_of) + 1)
  // Use the lower of the clean historical surplus and budget headroom.
  // Keep recurring housing payments in spending even when the schedule ends.
  const spending = Math.ceil(
    Math.max(cf.planned_spend ?? 0, cf.fixed_commitments, cf.monthly_income - cf.discretionary_available),
  )
  const defaults: DecisionInputs = {
    liquid: w.current_status.investment_value,
    separateReserve: 0,
    otherAtDelivery: 0,
    closing: 0,
    furniture: w.savings_plan.furnishing_budget,
    discount: 0,
    safeYield: 0,
    babyBills: s.baby_plan.remaining_scheduled ?? s.baby_plan.remaining_amount,
    extraMonthly: w.savings_plan.assumptions.baby_routine_monthly,
    essentials: Math.ceil(ef.monthly_essentials),
    reserveMonths: Math.max(6, Math.ceil(ef.target_months)),
    monthlyNet: Math.floor(cf.monthly_income),
    spending,
    stress: 15,
    bufferPct: 2,
    rate: benchmark.rate,
    cat: 0,
    fee: 0,
    insurance: 0,
    loan: 0,
    schoolTarget: ed.tec_cost_max,
    schoolBalance: 0,
    schoolReturn: 5,
    schoolMonths: index(ed.target_month) - start,
    retirementSpend: Math.ceil(ef.monthly_essentials),
    retirementYears: 25,
    drawYears: 25,
    realReturn: 2,
    retirementBalance: records.reduce((sum, a) => sum + a.current_balance, 0),
    payroll: 0,
  }
  if (!validOverrides(defaults)) return null
  const payments = w.monthly_projection?.slice(1).map((row, i) => row.paid - w.monthly_projection[i].paid) ?? []
  // The projection starts at today's paid balance. Only the summary knows
  // whether this month's balloon has already posted.
  const lumps = s.year_end_goal_plan?.known_lumps
  const pendingBalloon =
    Array.isArray(lumps) &&
    lumps.some(
      (row) =>
        row?.month === w.as_of.slice(0, 7) &&
        row.month === w.schedule.lump_sum_month &&
        row.amount === w.schedule.lump_sum_amount &&
        row.label === 'WEST balloon payment',
    )
  return {
    asOf: w.as_of,
    delivery: w.delivery_date,
    due,
    dueNow,
    months,
    payments,
    balloonMonth: w.schedule.lump_sum_month,
    balloonAmount: w.schedule.lump_sum_amount,
    pendingBalloon,
    reserveFloor: ef.target,
    recordedReserve: ef.current,
    reserveDate: ef.confirmed_at,
    gbmDate: w.staleness?.gbm_confirmed_at,
    aforeDates: records.map((a) => a.last_updated),
    monthsOfHistory: w.savings_plan.assumptions.clean_months_used,
    schoolStart: ed.start_month,
    schoolEnd: ed.target_month,
    schoolPlan: ed.monthly_contribution,
    schoolDelay: Math.max(0, start - index(w.as_of) - 1),
    defaults,
  }
}
export type HouseholdBase = NonNullable<ReturnType<typeof householdBase>>

// End-of-month deposits, annual effective return. Education uses future nominal
// tuition. Retirement uses today's pesos and inflation-indexed contributions.
export function monthlySaving(target: number, balance: number, months: number, annual: number) {
  const logRate = Math.log1p(annual / 100) / 12
  const growth = Math.expm1(logRate * months)
  const factor = logRate === 0 ? months : growth / Math.expm1(logRate)
  return Math.ceil(Math.max(0, target - balance * (1 + growth)) / factor)
}
export function paymentFactor(rate: number, years: number) {
  const i = rate / 1200
  return i === 0 ? 1 / (years * 12) : i / -Math.expm1(-years * 12 * Math.log1p(i))
}

export function simulateFamily(base: HouseholdBase, v: DecisionInputs, beforePayoff = 0) {
  if (!validOverrides(v) || v.discount > base.dueNow || v.loan > base.due || v.essentials > v.spending) return null
  const school = monthlySaving(v.schoolTarget, v.schoolBalance, v.schoolMonths, v.schoolReturn)
  const retirementTarget = v.retirementSpend * 12 * v.drawYears
  const retirementAt = (rate: number) =>
    Math.max(0, monthlySaving(retirementTarget, v.retirementBalance, v.retirementYears * 12, rate) - v.payroll)
  const retirementNeeded = retirementAt(v.realReturn)
  const retirement = v.retirementBudget ?? retirementNeeded
  const beforeSchool = v.monthlyNet - v.spending - v.extraMonthly - retirement
  const monthly = beforeSchool - school
  const buffer = Math.ceil((v.monthlyNet * v.bufferPct) / 100)
  const stressed = Math.floor(monthly - (v.monthlyNet * v.stress) / 100)
  const room = stressed - buffer
  // No pending sale, home equity, crypto, Infonavit, bonus, growth, or
  // automatically summed accounts. Exclude partial current and closing months.
  const fullMonths = Math.max(0, base.months - 1)
  const saved = Math.floor(fullMonths * monthly + Math.min(fullMonths, base.schoolDelay) * school)
  const reserveFor = (payment: number) =>
    Math.max(base.reserveFloor, (v.essentials + v.extraMonthly + payment) * v.reserveMonths)
  const floor = reserveFor(0)
  const cashNow = v.liquid - v.babyBills - v.closing - v.furniture - beforePayoff
  const available = cashNow + saved + v.otherAtDelivery
  const protectedCash = (payment: number) => Math.max(0, reserveFor(payment) - v.separateReserve)
  const earlyMargin = cashNow - (base.dueNow - v.discount) - protectedCash(0)
  const cashMargin = available - base.due - protectedCash(0)
  const discountNeeded =
    base.payments.length === base.months
      ? Math.max(
          0,
          Math.ceil(
            base.dueNow -
              base.payments.reduce(
                (pv, amount, i) => pv + amount / (1 + v.safeYield / 100) ** ((i + 1) / 12),
                base.due / (1 + v.safeYield / 100) ** (base.months / 12),
              ),
          ),
        )
      : null
  const terms = [5, 10, 15, 20].map((years) => {
    const factor = paymentFactor(v.rate, years)
    const margin = (loan: number) =>
      available - base.due + loan * (1 - v.fee / 100) - protectedCash(loan * factor + v.insurance)
    // Solve the reserve inequality including the mortgage's own payment.
    // Max of three linear bounds (no shortfall, stated floor, months of costs).
    const net = 1 - v.fee / 100
    const slope = net - v.reserveMonths * factor
    const gap = base.due - available
    const minimum =
      slope <= 0
        ? null
        : Math.ceil(
            Math.max(
              0,
              gap / net,
              (gap + base.reserveFloor - v.separateReserve) / net,
              (gap + (v.essentials + v.extraMonthly + v.insurance) * v.reserveMonths - v.separateReserve) / slope,
            ),
          )
    const maxAffordable = Math.max(0, Math.min(base.due, Math.floor((room - v.insurance) / factor)))
    const loan = v.loan || (cashMargin >= 0 ? 0 : Math.min(base.due, minimum ?? base.due))
    const payment = loan ? Math.ceil(loan * factor + v.insurance) : 0
    const interest = v.rate === 0 ? 0 : Math.round(loan * (factor * years * 12 - 1))
    const cost = loan ? Math.round(loan * (factor * years * 12 - 1 + v.fee / 100) + v.insurance * years * 12) : 0
    const cushion = loan ? Math.floor(margin(loan)) : Math.floor(cashMargin)
    return {
      years,
      minimum,
      loan,
      payment,
      // Size reserves with the same instalment as the loan inequality.
      // Rounding each payment up first can overstate the required reserve.
      reserve: reserveFor(loan ? loan * factor + v.insurance : 0),
      interest,
      cost,
      maxAffordable,
      cushion,
      extraCashNeeded: Math.max(0, Math.ceil(-(maxAffordable ? margin(maxAffordable) : cashMargin))),
      monthlyLeft: monthly - payment,
      stressLeft: stressed - payment,
      fits: loan > 0 && cushion >= 0 && payment <= room,
    }
  })
  const best = cashMargin < 0 ? terms.find((t) => t.fits) : undefined
  const path =
    cashNow + v.furniture + v.closing + Math.min(0, saved) < 0
      ? 'bridge'
      : room < 0
        ? 'monthly-gap'
        : cashMargin >= 0
          ? 'cash'
          : best
            ? 'mortgage'
            : 'gap'
  return {
    path,
    floor,
    earlyMargin,
    discountNeeded,
    cashMargin,
    saved,
    available,
    monthly,
    stressed,
    buffer,
    room,
    school,
    schoolAtZero: monthlySaving(v.schoolTarget, v.schoolBalance, v.schoolMonths, 0),
    retirement,
    retirementNeeded,
    retirementAtZero: retirementAt(0),
    retirementTarget,
    terms,
    best,
  }
}

// Highest retirement transfer that still funds tuition and passes both cash
// tests. Lower contributions increase closing cash AND monthly debt capacity.
export function compareFamily(base: HouseholdBase, v: DecisionInputs) {
  const plan = simulateFamily(base, v)
  if (!plan) return null
  const fits = (p: typeof plan) => p?.path === 'cash' || p?.path === 'mortgage'
  let low = 0
  let high = Math.ceil(plan.retirementNeeded)
  let alternative = null
  while (low <= high && !fits(plan)) {
    const mid = Math.floor((low + high) / 2)
    const trial = simulateFamily(base, { ...v, retirementBudget: mid })
    if (trial && fits(trial)) {
      alternative = {
        retirement: mid,
        loan: trial.best?.loan ?? 0,
        years: trial.best?.years ?? 0,
        payment: trial.best?.payment ?? 0,
        stressLeft: trial.best?.stressLeft ?? trial.stressed,
      }
      low = mid + 1
    } else high = mid - 1
  }
  return { ...plan, alternative }
}

// Defer optional furnishing, never the baby bills. Keep the same stress and buffer tests.
export function stagedFamily(base: HouseholdBase, v: DecisionInputs) {
  const test = { ...v, furniture: 0 }
  const result = compareFamily(base, test)
  if (!result) return null
  const retirementBudget = result.alternative?.retirement ?? result.retirement
  const inputs = { ...v, furniture: 0, retirementBudget }
  const plan = simulateFamily(base, inputs)
  if (!plan || !['mortgage', 'cash'].includes(plan.path)) return null
  return {
    retirementBudget,
    buffer: plan.buffer,
    loan: plan.best?.loan ?? 0,
    years: plan.best?.years ?? 0,
    payment: plan.best?.payment ?? 0,
    stressLeft: plan.best?.stressLeft ?? plan.stressed,
  }
}
