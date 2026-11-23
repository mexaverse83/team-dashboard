import { describe, expect, it } from 'vitest'
import {
  dropDefaultIncomeColumns, incomeCurrency, isMissingIncomeColumn, monthlyRecurringIncomeMxn, recurringIncomeForMonth,
  recurringIncomeMxn, recurringIncomePaysInMonth, recurringIncomeStatus, recurringIncomeSteps, scheduleOrderError,
  usdRateNote, validateIncomeSchedule,
} from '@/lib/recurring-income'

// The live rows, with the planned Dec 2026 switch applied.
const MXN_SALARY = { name: 'Nexaminds Salary', amount: 120000, recurrence: 'monthly', day_of_month: 1, start_date: null, end_date: '2026-11-30', currency: 'MXN', active: true }
const USD_SALARY = { name: 'Nexaminds Salary (USD)', amount: 7500, recurrence: 'monthly', day_of_month: 1, start_date: '2026-12-01', end_date: null, currency: 'USD', active: true }
const LAURA = { name: 'Laura Salary', amount: 74800, recurrence: 'monthly', day_of_month: 1, start_date: null, active: true }
const FREELANCE = { name: 'Freelance', amount: 21600, recurrence: 'monthly', day_of_month: 1, start_date: '2026-09-01', active: true }
const ROWS = [MXN_SALARY, USD_SALARY, LAURA, FREELANCE]

describe('recurring income schedule', () => {
  it('a row pays only in months whose pay date is inside start_date..end_date', () => {
    expect(recurringIncomePaysInMonth(MXN_SALARY, '2026-11')).toBe(true)
    expect(recurringIncomePaysInMonth(MXN_SALARY, '2026-12')).toBe(false)
    expect(recurringIncomePaysInMonth(USD_SALARY, '2026-11')).toBe(false)
    expect(recurringIncomePaysInMonth(USD_SALARY, '2026-12')).toBe(true)
    // Starting mid-month after the pay day: the first payment is next month.
    expect(recurringIncomePaysInMonth({ ...USD_SALARY, start_date: '2026-12-15' }, '2026-12')).toBe(false)
    expect(recurringIncomePaysInMonth({ ...USD_SALARY, start_date: '2026-12-15' }, '2027-01')).toBe(true)
    expect(recurringIncomePaysInMonth({ ...LAURA, active: false }, '2026-11')).toBe(false)
  })

  it('November keeps the MXN salary, December swaps in the USD one', () => {
    expect(recurringIncomeForMonth(ROWS, '2026-11').map(r => r.name)).toEqual(['Nexaminds Salary', 'Laura Salary', 'Freelance'])
    expect(recurringIncomeForMonth(ROWS, '2026-12').map(r => r.name)).toEqual(['Nexaminds Salary (USD)', 'Laura Salary', 'Freelance'])
  })

  it('keeps the latest start_date per name and never merges unnamed rows', () => {
    const raise = [{ name: 'Freelance', amount: 14000, start_date: null }, { name: 'freelance ', amount: 18500, start_date: '2026-09-01' }]
    expect(recurringIncomeForMonth(raise, '2026-09').map(r => r.amount)).toEqual([18500])
    expect(recurringIncomeForMonth([{ amount: 1 }, { amount: 2 }], '2026-09')).toHaveLength(2)
  })

  it('status relative to today', () => {
    expect(recurringIncomeStatus(MXN_SALARY, '2026-11-23')).toBe('live')
    expect(recurringIncomeStatus(MXN_SALARY, '2026-11-30')).toBe('live')
    expect(recurringIncomeStatus(MXN_SALARY, '2026-12-01')).toBe('ended')
    expect(recurringIncomeStatus(USD_SALARY, '2026-11-23')).toBe('upcoming')
    expect(recurringIncomeStatus(USD_SALARY, '2026-12-01')).toBe('live')
  })
})

describe('currency', () => {
  it('a missing currency (before the migration) is MXN', () => {
    expect(incomeCurrency({})).toBe('MXN')
    expect(incomeCurrency({ currency: 'usd' })).toBe('USD')
  })

  it('converts USD at the given rate and refuses to guess without one', () => {
    expect(recurringIncomeMxn(USD_SALARY, 18.44)).toBe(138300)
    expect(recurringIncomeMxn(USD_SALARY, null)).toBeNull()
    expect(recurringIncomeMxn(USD_SALARY, 0)).toBeNull()
    expect(recurringIncomeMxn(MXN_SALARY, null)).toBe(120000)
    expect(monthlyRecurringIncomeMxn({ amount: 24000, recurrence: 'annual' }, null)).toBe(2000)
  })

  it('names the rate in the posted description', () => {
    expect(usdRateNote(7500, 18.4412)).toBe('US$7,500 @ 18.44')
  })
})

describe('recurringIncomeSteps', () => {
  it('adds only the difference when the USD salary replaces the MXN one', () => {
    const steps = recurringIncomeSteps(ROWS, '2026-11', '2027-12', r => monthlyRecurringIncomeMxn(r, 18.44) ?? 0)
    expect(steps).toEqual([{ start_date: '2026-12-01', monthly_amount: 138300 - 120000 }])
  })

  it('an ending row with no replacement is a negative step', () => {
    const steps = recurringIncomeSteps([LAURA, { ...FREELANCE, end_date: '2027-02-28' }], '2026-11', '2027-12', r => Number(r.amount))
    expect(steps).toEqual([{ start_date: '2027-03-01', monthly_amount: -21600 }])
  })
})

describe('validation', () => {
  it('cleans currency and dates and rejects bad values', () => {
    expect(validateIncomeSchedule({ currency: 'usd', start_date: '2026-12-01', end_date: '' })).toEqual({ ok: true, values: { currency: 'USD', start_date: '2026-12-01', end_date: null } })
    expect(validateIncomeSchedule({ currency: 'EUR' })).toMatchObject({ ok: false })
    expect(validateIncomeSchedule({ end_date: '2026-11-31' })).toMatchObject({ ok: false })
    expect(validateIncomeSchedule({ end_date: 20261130 })).toMatchObject({ ok: false })
    expect(validateIncomeSchedule({ name: 'x' })).toEqual({ ok: true, values: {} })
    expect(scheduleOrderError('2026-12-01', '2026-11-30')).toMatch(/end_date/)
    expect(scheduleOrderError('2026-12-01', '2026-12-01')).toBeNull()
    expect(scheduleOrderError(null, '2026-11-30')).toBeNull()
  })

  it('recognises the pre-migration error and only drops columns that change nothing', () => {
    expect(isMissingIncomeColumn({ code: 'PGRST204', message: "Could not find the 'currency' column of 'finance_recurring_income' in the schema cache" })).toBe(true)
    expect(isMissingIncomeColumn({ code: '42703', message: 'column "end_date" does not exist' })).toBe(true)
    expect(isMissingIncomeColumn({ code: '23505', message: 'duplicate key' })).toBe(false)
    expect(dropDefaultIncomeColumns({ name: 'x', currency: 'MXN', end_date: null })).toEqual({ name: 'x' })
    expect(dropDefaultIncomeColumns({ currency: 'USD' })).toBeNull()
    expect(dropDefaultIncomeColumns({ end_date: '2026-11-30' })).toBeNull()
  })
})
