// finance_recurring_income rules shared by the processor, the summary, the
// forecast, the API and the Income page. Pure (no I/O), so client-safe.
//
// A row lives from start_date to end_date (both inclusive, both optional) and
// pays on day_of_month. It counts in a month only when that month's pay date
// falls inside its life: a salary that ends Nov 30 pays in November and never
// again; one that starts Dec 1 first pays in December. USD rows (Dec 2026:
// Bernardo's US$7,500 salary) count in MXN at a USD/MXN rate the caller
// supplies; without a rate a USD row has no MXN value (null), never a guess.
//
// Before supabase-2026-11-recurring-income-currency.sql the currency and
// end_date columns don't exist: a missing currency means MXN, a missing
// end_date means open-ended.
import { dueDateInMonth } from '@/lib/recurring-dates'
import { formatMoney } from '@/lib/format'
import { addMonthsKey, isValidDateKey } from '@/lib/dates'

export type IncomeCurrency = 'MXN' | 'USD'
export const INCOME_CURRENCIES: readonly IncomeCurrency[] = ['MXN', 'USD']

/** Monthly equivalent divisor per recurrence. */
export const RI_DIVISOR: Record<string, number> = { monthly: 1, bimonthly: 2, annual: 12 }

export interface RecurringIncomeLike {
  name?: string | null
  amount?: number | string | null
  recurrence?: string | null
  day_of_month?: number | string | null
  start_date?: string | null
  end_date?: string | null
  currency?: string | null
  active?: boolean | null
}

export const RECURRING_INCOME_MIGRATION = 'supabase-2026-11-recurring-income-currency.sql'
export const PENDING_INCOME_MIGRATION_MESSAGE =
  `Database update pending: currency and end dates on recurring income need ${RECURRING_INCOME_MIGRATION} applied first.`

const dateOnly = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null)

export function incomeCurrency(row: Pick<RecurringIncomeLike, 'currency'>): IncomeCurrency {
  return String(row.currency ?? '').toUpperCase() === 'USD' ? 'USD' : 'MXN'
}

/** The row's pay date in `month` (YYYY-MM), clamped to the month's last day. */
export function recurringIncomePayDate(row: Pick<RecurringIncomeLike, 'day_of_month'>, month: string): string {
  return dueDateInMonth(month, Number(row.day_of_month) || 1)
}

/** True when the row pays in `month`: active, and that month's pay date sits inside start_date..end_date. */
export function recurringIncomePaysInMonth(row: RecurringIncomeLike, month: string): boolean {
  if (row.active === false) return false
  const pay = recurringIncomePayDate(row, month)
  const start = dateOnly(row.start_date)
  const end = dateOnly(row.end_date)
  if (start && pay < start) return false
  if (end && pay > end) return false
  return true
}

/**
 * The rows that pay in `month`, one per income name (the processor posts one
 * row per name per month): a raise modeled as a new row with a later
 * start_date replaces the older one.
 */
export function recurringIncomeForMonth<T extends RecurringIncomeLike>(rows: readonly T[], month: string): T[] {
  const byName = new Map<string, T>()
  let unnamed = 0
  for (const row of rows) {
    if (!recurringIncomePaysInMonth(row, month)) continue
    // Unnamed rows can't be told apart, so none of them replaces another.
    const key = String(row.name ?? '').trim().toLowerCase() || `\u0000${unnamed++}`
    const current = byName.get(key)
    if (!current || (dateOnly(row.start_date) || '') > (dateOnly(current.start_date) || '')) byName.set(key, row)
  }
  return [...byName.values()]
}

export type RecurringIncomeStatus = 'upcoming' | 'live' | 'ended'

/** Relative to `today` (YYYY-MM-DD): not started yet, running, or past its end_date. */
export function recurringIncomeStatus(row: Pick<RecurringIncomeLike, 'start_date' | 'end_date'>, today: string): RecurringIncomeStatus {
  const start = dateOnly(row.start_date)
  const end = dateOnly(row.end_date)
  if (end && end < today) return 'ended'
  if (start && start > today) return 'upcoming'
  return 'live'
}

/** One payment in MXN: MXN rows as is, USD rows × rate (null without a usable rate). */
export function recurringIncomeMxn(row: Pick<RecurringIncomeLike, 'amount' | 'currency'>, usdMxn: number | null | undefined): number | null {
  const amount = Number(row.amount) || 0
  if (incomeCurrency(row) === 'MXN') return amount
  return usdMxn && Number.isFinite(usdMxn) && usdMxn > 0 ? roundCents(amount * usdMxn) : null
}

/** Monthly MXN equivalent (bimonthly ÷ 2, annual ÷ 12); null for a USD row without a rate. */
export function monthlyRecurringIncomeMxn(row: Pick<RecurringIncomeLike, 'amount' | 'currency' | 'recurrence'>, usdMxn: number | null | undefined): number | null {
  const mxn = recurringIncomeMxn(row, usdMxn)
  return mxn === null ? null : mxn / (RI_DIVISOR[row.recurrence || 'monthly'] || 1)
}

export function roundCents(n: number): number {
  return Math.round(n * 100) / 100
}

/** "US$7,500 @ 18.44" — the posted amount and the rate it was converted at. */
export function usdRateNote(amountUsd: number, rate: number): string {
  return `${formatMoney(amountUsd, { currency: 'USD', showCurrency: true, mode: Number.isInteger(amountUsd) ? 'full' : 'precise' })} @ ${rate.toFixed(2)}`
}

/**
 * Validates the currency / start_date / end_date fields of a create or update
 * body. Returns the cleaned values for the keys present, or an error message.
 */
export function validateIncomeSchedule(body: Record<string, unknown>): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const values: Record<string, unknown> = {}
  if ('currency' in body) {
    const raw = body.currency == null || body.currency === '' ? 'MXN' : String(body.currency).toUpperCase()
    if (!INCOME_CURRENCIES.includes(raw as IncomeCurrency)) return { ok: false, error: 'currency must be MXN or USD' }
    values.currency = raw
  }
  for (const key of ['start_date', 'end_date'] as const) {
    if (!(key in body)) continue
    const raw = body[key]
    if (raw == null || raw === '') { values[key] = null; continue }
    if (typeof raw !== 'string' || !isValidDateKey(raw)) return { ok: false, error: `${key} must be a date (YYYY-MM-DD)` }
    values[key] = raw
  }
  return { ok: true, values }
}

/** PostgREST's answer when the currency / end_date columns don't exist yet. */
export function isMissingIncomeColumn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false
  const text = String(error.message ?? '')
  const namesColumn = /\b(currency|end_date)\b/.test(text)
  return namesColumn && (error.code === 'PGRST204' || error.code === '42703' || /schema cache|does not exist/i.test(text))
}

/**
 * Before the migration, `currency: 'MXN'` and `end_date: null` change nothing
 * (that is what a missing column means), so they can be dropped and the write
 * retried. Anything else needs the columns.
 */
export function dropDefaultIncomeColumns(row: Record<string, unknown>): Record<string, unknown> | null {
  if ('currency' in row && row.currency !== 'MXN') return null
  if ('end_date' in row && row.end_date != null) return null
  return Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'currency' && k !== 'end_date'))
}

/** end_date before start_date (both set) is not a schedule. */
export function scheduleOrderError(start: string | null | undefined, end: string | null | undefined): string | null {
  const s = dateOnly(start)
  const e = dateOnly(end)
  return s && e && e < s ? 'end_date must be on or after start_date' : null
}

/**
 * How monthly recurring income changes after `month`, as step entries the
 * year-end plan adds to the run rate from their start month: +amount when a
 * row starts paying, −amount when one stops (end_date), so a salary replaced
 * by another (MXN ending Nov 30, USD from Dec 1) adds only the difference.
 */
export function recurringIncomeSteps<T extends RecurringIncomeLike>(
  rows: readonly T[],
  month: string,
  lastMonth: string,
  monthlyMxn: (r: T) => number,
): Array<{ start_date: string; monthly_amount: number }> {
  const total = (m: string) => recurringIncomeForMonth(rows, m).reduce((s, r) => s + monthlyMxn(r), 0)
  const steps: Array<{ start_date: string; monthly_amount: number }> = []
  let previous = total(month)
  for (let m = addMonthsKey(month, 1), i = 0; m <= lastMonth && i < 60; m = addMonthsKey(m, 1), i++) {
    const current = total(m)
    const delta = Math.round(current - previous)
    if (delta !== 0) steps.push({ start_date: `${m}-01`, monthly_amount: delta })
    previous = current
  }
  return steps
}
