import { describe, expect, it } from 'vitest'
import {
  compareFamily,
  decisionId,
  householdBase,
  monthlySaving,
  paymentFactor,
  stagedFamily,
  validOverrides,
} from '@/lib/family-decision'
import { validEntry } from '@/lib/household-plan'
import { buildMonaFinancialContext } from '@/lib/mona-context.mjs'
import type { WestProjection } from '@/lib/server/west'
import type { SummaryResponse } from '@/lib/summary/types'

const summary = {
  cash_flow: {
    monthly_income: 200000,
    fixed_commitments: 75000,
    planned_spend: 109000,
    discretionary_available: 91000,
  },
  emergency_fund: { current: 320000, target: 390000, target_months: 6, monthly_essentials: 65000 },
  baby_plan: {
    remaining_scheduled: 72000,
    education: { tec_cost_max: 3200000, start_month: '2027-05', target_month: '2045-08', monthly_contribution: 7500 },
  },
} as unknown as SummaryResponse
const west = {
  as_of: '2026-12-11',
  target: 9800000,
  current_status: { amount_paid: 1200000, investment_value: 5800000, total_available: 9500000 },
  projected_at_delivery: { total_paid: 1500000, total_projected: 11500000 },
  monthly_projection: Array.from({ length: 13 }, (_, i) => ({ paid: 1200000 + 25000 * i })),
  schedule: {},
  delivery_date: '2027-12-11',
  months_to_delivery: 12,
  savings_plan: { furnishing_budget: 700000, assumptions: { clean_months_used: 3, baby_routine_monthly: 5500 } },
} as unknown as WestProjection
const retirement = {
  records: [
    { instrument_type: 'afore', current_balance: 900000 },
    { instrument_type: 'infonavit', current_balance: 300000 },
  ],
}
const base = householdBase(summary, west, retirement)!
const v = base.defaults
const trial = { ...v, furniture: 0, retirementBudget: 5000 }

describe('WEST and family planning', () => {
  it('counts paid instalments once and excludes tentative assets, protected funds and retirement credits', () => {
    expect(base).toMatchObject({ dueNow: 8600000, due: 8300000, months: 12 })
    expect(v).toMatchObject({ liquid: 5800000, separateReserve: 0, retirementBalance: 900000, schoolMonths: 219 })
    expect(householdBase(summary, west, { records: [retirement.records[1]] })).toBeNull()
    expect(householdBase(summary, { ...west, projected_at_delivery: null }, retirement)).toBeNull()
  })
  it('uses ordinary annuities, including zero and negative real returns', () => {
    expect(monthlySaving(240000, 120000, 120, 0)).toBe(1000)
    expect(monthlySaving(100, 120, 12, 1)).toBe(0)
    expect(monthlySaving(240000, 120000, 120, -1)).toBeGreaterThan(1000)
    expect(paymentFactor(0, 10)).toBe(1 / 120)
    expect(paymentFactor(10, 20) * 1000000).toBeCloseTo(9650.22, 2)
  })
  it('shows the reserve cost of paying early and discounts scheduled payments separately', () => {
    const a = compareFamily(base, { ...trial, safeYield: 8 })!
    expect(a.discountNeeded).toBeGreaterThan(600000)
    expect(a.earlyMargin).toBe(trial.liquid - trial.babyBills - base.dueNow - a.floor)
    expect(a.saved).toBe(11 * a.monthly + 4 * a.school)
    const b = compareFamily(base, { ...trial, discount: 200000, otherAtDelivery: 500000 })!
    expect(b.earlyMargin - a.earlyMargin).toBe(200000)
    expect(b.cashMargin - a.cashMargin).toBe(500000)
  })
  it('sizes each loan including insurance, fee and reserve for its own payments, independently of CAT', () => {
    const quote = { ...trial, fee: 1.5, insurance: 1400, rate: 9, cat: 12 }
    const a = compareFamily(base, quote)!
    expect(a.terms).toEqual(compareFamily(base, { ...quote, cat: 17 })!.terms)
    for (const t of a.terms) {
      expect(t.cushion).toBeGreaterThanOrEqual(0)
      const smaller = compareFamily(base, { ...quote, loan: t.loan - 1 })!.terms.find((x) => x.years === t.years)!
      expect(smaller.cushion).toBeLessThan(0)
      expect(t.cost).toBeCloseTo(t.interest + t.loan * 0.015 + 1400 * 12 * t.years, -1)
    }
    expect(a.best).toEqual(a.terms.find((t) => t.fits))
    expect(a.best!.stressLeft).toBeGreaterThanOrEqual(a.buffer)
  })
  it('reserves baby bills and does not force a loan when cash suffices or income fails', () => {
    const cash = compareFamily(base, { ...trial, liquid: 13000000, insurance: 5000 })!
    expect(cash.path).toBe('cash')
    expect(cash.terms.every((t) => !t.loan && !t.cost)).toBe(true)
    expect(compareFamily(base, { ...trial, liquid: 1 })!.path).toBe('bridge')
    expect(compareFamily(base, { ...trial, stress: 75 })!.path).toBe('monthly-gap')
    expect(compareFamily(base, { ...trial, loan: base.due + 1 })).toBeNull()
    expect(compareFamily(base, { ...trial, discount: base.dueNow + 1 })).toBeNull()
  })
  it('keeps education funded in a leaner alternative and matches the interactive preview', () => {
    const a = compareFamily(base, v)!
    const staged = stagedFamily(base, v)!
    expect(a.path).toBe('monthly-gap')
    expect(staged.retirementBudget).toBeLessThan(a.retirementNeeded)
    const b = compareFamily(base, { ...v, retirementBudget: staged.retirementBudget, furniture: 0 })!
    expect(b.school).toBe(a.school)
    expect(b.best).toMatchObject({ loan: staged.loan, years: staged.years, payment: staged.payment })
    expect(staged.stressLeft).toBeGreaterThanOrEqual(staged.buffer)
  })
  it('only accepts bounded numeric overrides in the single shared scenario', () => {
    const entry = {
      id: decisionId,
      kind: 'family-decision' as const,
      label: 'WEST',
      date: '2026-12-11',
      inputs: { rate: 10 },
    }
    expect(validEntry(entry)).toBe(true)
    expect(validEntry({ ...entry, id: 'other' })).toBe(false)
    for (const invalid of [
      { hidden: 12 },
      { closing: -1 },
      { stress: null },
      { rate: '12' },
      { rate: NaN },
      { drawYears: 0 },
      { reserveMonths: 2 },
      [],
    ]) {
      expect(validOverrides(invalid)).toBe(false)
    }
  })
  it('shares the same saved decision with Mona without sending retirement notes, projections or account labels', () => {
    const planner = {
      entries: [
        { kind: 'family-decision', id: decisionId, inputs: { insurance: 3456 } },
        { kind: 'account', balance: 42000, protected: 35000, label: 'SECRET' },
      ],
    }
    const text = buildMonaFinancialContext({
      summary,
      west,
      retirement: { ...retirement, projections: 'SECRET' },
      planner,
    })
    expect(text).toContain('"householdOverrides":{"insurance":3456}')
    expect(text).toContain('"reserved":35000')
    expect(text).toContain('"result":' + JSON.stringify(compareFamily(base, { ...v, insurance: 3456 })))
    expect(text).not.toContain('SECRET')
  })
})
