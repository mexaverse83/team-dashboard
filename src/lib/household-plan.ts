import { addDaysKey, addMonthsKey, daysInMonth, isValidDateKey, mexicoCityToday } from '@/lib/dates'
import { bbvaCycleFor } from '@/lib/payment-methods'
import { decisionId, validOverrides, type Overrides } from '@/lib/family-decision'
import { payoffId, validPayoff, type PayoffInputs } from '@/lib/west-payoff'
import { OWNERS } from '@/lib/owners'

export interface Scenario {
  amount: number
  inForecast?: boolean
  bbva?: boolean
  term: number
  first: string
  monthlyChange: number
  usd: number
  rateChange: number
  delay: number
  deliveryShift: number
}

export type PlanEntry = { id: string; label: string; date: string } & (
  | { kind: 'west-payoff'; inputs: PayoffInputs; verified: boolean }
  | { kind: 'family-decision'; inputs: Overrides }
  | { kind: 'account'; balance: number; protected: number }
  | { kind: 'scenario'; inputs: Scenario }
  | { kind: 'review'; owner: string; done: boolean }
  | { kind: 'forecast'; expected: number; spending: number; income: number }
  | { kind: 'payment'; amount: number }
  | { kind: 'move'; amount: number; from: string; to: string; purpose: string }
)
export type Entry<K extends PlanEntry['kind']> = Extract<PlanEntry, { kind: K }>
export interface PlanState {
  revision: number
  entries: PlanEntry[]
}
const text = (s: unknown) => typeof s === 'string' && !!s.trim() && s.length <= 120
const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e10
const count = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max
const validDay = (v: unknown) => typeof v === 'string' && isValidDateKey(v)
export function validScenario(s: Scenario) {
  return (
    !!s &&
    money(s.amount) &&
    s.amount >= 0 &&
    count(s.term, 1, 60) &&
    (s.inForecast == null || typeof s.inForecast === 'boolean') &&
    (s.bbva == null || typeof s.bbva === 'boolean') &&
    (s.term === 1 || (!s.inForecast && !s.bbva)) &&
    validDay(s.first) &&
    money(s.monthlyChange) &&
    money(s.usd) &&
    s.usd >= 0 &&
    money(s.rateChange) &&
    money(s.usd * s.rateChange) &&
    count(s.delay, 0, 90) &&
    count(s.deliveryShift, -120, 120)
  )
}
export function validEntry(e: PlanEntry) {
  if (!e || !text(e.id) || !text(e.label) || !validDay(e.date)) return false
  if (e.id === decisionId && e.kind !== 'family-decision') return false
  if (e.id === payoffId && e.kind !== 'west-payoff') return false
  switch (e.kind) {
    case 'west-payoff':
      return e.id === payoffId && typeof e.verified === 'boolean' && validPayoff(e.inputs)
    case 'family-decision':
      return e.id === decisionId && validOverrides(e.inputs)
    case 'account':
      return money(e.balance) && money(e.protected) && e.protected >= 0 && e.protected <= e.balance
    case 'scenario':
      return validScenario(e.inputs)
    case 'review':
      return OWNERS.includes(e.owner) && typeof e.done === 'boolean'
    case 'forecast':
      return money(e.expected) && money(e.spending) && money(e.income)
    case 'payment':
      return money(e.amount) && e.amount > 0
    case 'move':
      return money(e.amount) && e.amount > 0 && text(e.from) && text(e.to) && e.from !== e.to && text(e.purpose)
    default:
      return false
  }
}

export function availableCash(entries: PlanEntry[], today = mexicoCityToday()) {
  const accounts = entries.filter((e): e is Entry<'account'> => e.kind === 'account')
  if (!accounts.length || accounts.some((a) => a.date !== today)) return null
  return accounts.reduce((s, a) => s + a.balance - a.protected, 0)
}

export type CashDay = { date: string; net: number; running_balance: number }
export function plannedPayments(entries: PlanEntry[]) {
  return entries.flatMap((e) =>
    e.kind === 'payment'
      ? [{ date: e.date, type: 'planned_expense' as const, amount_mxn: -e.amount, name: e.label }]
      : [],
  )
}

/** Starting from an unadjusted forecast, add each manually scheduled outflow once. */
export function plannedSeries<T extends CashDay>(entries: PlanEntry[], series: T[]) {
  const scheduled = new Map<string, number>()
  for (const e of entries) if (e.kind === 'payment') scheduled.set(e.date, (scheduled.get(e.date) ?? 0) + e.amount)
  let cumulative = 0
  return series.map((day) => {
    const bills = scheduled.get(day.date) ?? 0
    cumulative += bills
    return {
      ...day,
      net: day.net - bills,
      running_balance: day.running_balance - cumulative,
      ...('outflow' in day ? { outflow: Number(day.outflow) + bills } : {}),
    }
  })
}

export function cashOutlook(entries: PlanEntry[], series: CashDay[], today: string) {
  const start = availableCash(entries, today)
  if (start == null || !series.length || series[0].date !== today) return null
  let low = start,
    date = today,
    balance = start
  const points = plannedSeries(entries, series).map((day) => {
    balance = Math.round((balance + day.net) * 100) / 100
    if (balance < low) {
      low = balance
      date = day.date
    }
    return { date: day.date, balance }
  })
  return { low, date, start, balance, points, daysBelow: points.filter((p) => p.balance < 0).length }
}

export function paymentSchedule(s: Scenario) {
  const cents = Math.round(s.amount * 100)
  const base = Math.floor(cents / s.term)
  return Array.from({ length: s.term }, (_, i) => {
    const month = addMonthsKey(s.first, i)
    const [y, m] = month.split('-').map(Number)
    const day = Math.min(Number(s.first.slice(8)), daysInMonth(y, m))
    return { date: month + '-' + String(day).padStart(2, '0'), amount: (base + Number(i < cents % s.term)) / 100 }
  })
}

export interface ScenarioBase {
  today: string
  savings: number
  weekly: number | null
  through: string | null
  msi: number
  west?: { months_to_delivery: number; capacity_target: number; projected_shortfall_at_delivery?: number } | null
  events: { date: string; type: string; amount_mxn: number }[]
  series: CashDay[]
  entries: PlanEntry[]
}

/** Incremental comparison against the current forecast. No changes to the actual ledger. */
export function simulate(s: Scenario, b: ScenarioBase) {
  const schedule = paymentSchedule(s)
  const cashDate = s.bbva ? bbvaCycleFor(s.first).due : s.first
  const monthlyDelta = s.monthlyChange + s.usd * s.rateChange
  const current = b.today.slice(0, 7)
  const payment = schedule.find((p) => p.date.startsWith(current))?.amount ?? 0
  const salary = [...b.events]
    .sort((a, b) => a.date.localeCompare(b.date))
    .find((e) => e.type === 'recurring_income' && e.date >= b.today && e.amount_mxn > 0)
  const delayed = salary ? addDaysKey(salary.date, s.delay) : null
  const missingIncome = salary?.date.startsWith(current) && !delayed?.startsWith(current) ? salary.amount_mxn : 0
  const savings = b.savings + monthlyDelta - (s.inForecast ? 0 : payment) - missingIncome
  const months = b.west ? Math.max(0, b.west.months_to_delivery + s.deliveryShift) : null
  const end = months == null ? null : addMonthsKey(current, months)
  const beforeDelivery = schedule.reduce((v, p) => (end && p.date.slice(0, 7) <= end ? v + p.amount : v), 0)
  const capacityChange =
    b.west && months != null
      ? monthlyDelta * (months + 1) +
        (months - b.west.months_to_delivery) * b.west.capacity_target -
        (s.inForecast ? 0 : beforeDelivery) -
        (end && salary && salary.date.slice(0, 7) <= end && delayed && delayed.slice(0, 7) > end
          ? salary.amount_mxn
          : 0)
      : null
  const series = b.series.map((day) => ({
    ...day,
    net:
      day.net -
      (s.inForecast ? 0 : (schedule.find((p) => (s.bbva ? cashDate : p.date) === day.date)?.amount ?? 0)) +
      (day.date === salary?.date ? -salary.amount_mxn : 0) +
      (day.date === delayed ? (salary?.amount_mxn ?? 0) : 0) +
      (day.date.endsWith('-01') || day.date === b.today ? monthlyDelta : 0),
  }))
  return {
    schedule,
    cashDate,
    savings,
    payment,
    capacityChange,
    end,
    delayed,
    projectedGap:
      b.west?.projected_shortfall_at_delivery != null && capacityChange != null
        ? Math.max(0, b.west.projected_shortfall_at_delivery - capacityChange)
        : null,
    msi: b.msi + (s.term > 1 ? payment : 0),
    weekly: b.weekly == null ? null : b.weekly - (b.through && s.first <= b.through && s.term === 1 ? s.amount : 0),
    cash: cashOutlook(b.entries, series, b.today),
  }
}

/** Annual effective real growth, deposits at month end. All values in today's MXN. */
export function projectCapital(start: number, monthly: number, rate: number, years: number, target: number) {
  const factor = Math.pow(1 + rate / 100, 1 / 12)
  const annual = [start]
  let value = start
  let reached: number | null = value >= target ? 0 : null
  for (let month = 1; month <= years * 12; month++) {
    value = value * factor + monthly
    if (value >= target && reached == null) reached = month
    if (month % 12 === 0) annual.push(value)
  }
  return { annual, value, contributions: monthly * years * 12, growth: value - start - monthly * years * 12, reached }
}
