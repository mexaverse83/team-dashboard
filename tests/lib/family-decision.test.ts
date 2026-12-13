import { payoffId, westPayoff, validPayoff, payoffMarket, type PayoffInputs } from '@/lib/west-payoff'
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

describe('WEST October payoff', () => {
  const day = '2027-10-08'
  const october = { ...base, asOf: day, months: 2, payments: [50000, 50000] }
  const confirmed = (changes: PayoffInputs = {}) => ({
    date: day,
    verified: true,
    inputs: {
      liquid: 6300000,
      payoff: 8000000,
      closing: 120000,
      retirementBudget: 5000,
      furniture: 0,
      rate: 10,
      fee: 1,
      cat: 12,
      insurance: 1000,
      term: 20,
      maxLoan: 3500000,
      ...changes,
    },
  })
  it('projects through September only without moving the contractual delivery date', () => {
    const q = westPayoff(base, { otherAtDelivery: 2400000, discount: 450000, loan: 1300000, liquid: 9000000, rate: 0 })!
    expect(q).toMatchObject({
      phase: 'planning',
      delivery: '2027-12-11',
      due: 8375000,
      scheduled: 225000,
      fullMonths: 9,
      verdict: 'borrow',
    })
    expect(q.values).toMatchObject({ otherAtDelivery: 0, liquid: 5800000, rate: 11.29, loan: 0 })
    expect(q.plan!.saved).toBe(q.plan!.monthlyBeforeLoan * 9 + 4 * q.plan!.school)
    expect(q.plan!.choice!.stressLeft).toBeGreaterThanOrEqual(q.plan!.buffer)
    expect(q.plan!.choice!.loan + q.plan!.cashTowardPrice).toBe(q.due)
    expect(q.adjusted).toBe(true)
    expect(q.plan!.retirement).toBeLessThan(q.plannedRetirement!)
    expect(westPayoff({ ...base, payments: [1000] })).toBeNull()
  })
  it('honors explicit family priorities and does not force a loan', () => {
    const q = westPayoff(base, { furniture: 900000, retirementBudget: 51000 })!
    expect(q).toMatchObject({ verdict: 'wait', adjusted: false, plan: { retirement: 51000, furniture: 900000 } })
    expect(westPayoff({ ...base, asOf: '2027-11-01' })).toEqual({ phase: 'past' })
  })
  it('requires current confirmation and uses no forecast money in October', () => {
    const q = westPayoff(october, {}, confirmed())!
    expect(q).toMatchObject({
      phase: 'decision',
      verdict: 'borrow',
      fullMonths: 0,
      scheduled: 0,
      due: 8000000,
      plan: { saved: 0, choice: { years: 20 } },
    })
    expect(westPayoff(october, {}, { ...confirmed(), date: '2027-10-07' })!.verdict).toBe('wait')
    expect(westPayoff(october, {}, { ...confirmed(), verified: false })!.verdict).toBe('wait')
    for (const field of [
      'payoff',
      'liquid',
      'closing',
      'rate',
      'insurance',
      'fee',
      'cat',
      'term',
      'maxLoan',
    ] as const) {
      const saved = confirmed()
      delete saved.inputs[field]
      expect(westPayoff(october, {}, saved)!.verdict).toBe('wait')
    }
  })
  it('respects the actual offer and recommends no debt when confirmed cash covers all needs', () => {
    expect(westPayoff(october, {}, confirmed({ maxLoan: 20000 }))!.verdict).toBe('wait')
    expect(westPayoff(october, {}, confirmed({ term: 5 }))!.verdict).toBe('wait')
    const cash = {
      date: day,
      verified: true,
      inputs: { payoff: 8000000, liquid: 12000000, closing: 150000, retirementBudget: 10000 },
    }
    expect(westPayoff(october, {}, cash)).toMatchObject({ verdict: 'cash', missing: [], plan: { choice: undefined } })
    expect(
      westPayoff(october, {}, confirmed({ liquid: 7500000, separateReserve: 600000 }))!.plan!.choice!.loan,
    ).toBeLessThan(westPayoff(october, {}, confirmed({ liquid: 7500000 }))!.plan!.choice!.loan)
  })
  it('validates saved payoff records and gives Mona the same primary decision', () => {
    const entry = { ...confirmed(), kind: 'west-payoff' as const, id: payoffId, label: 'WEST' }
    expect(validEntry(entry)).toBe(true)
    expect(validEntry({ ...entry, id: 'anything' })).toBe(false)
    for (const invalid of [
      { payoff: 0 },
      { liquid: -20 },
      { rate: NaN },
      { term: 3 },
      { cat: null },
      { foo: 1 },
      { maxLoan: 0 },
    ]) {
      expect(validPayoff(invalid)).toBe(false)
    }
    const context = buildMonaFinancialContext({ summary, west, retirement, planner: { entries: [entry] } })
    expect(context).toContain('WEST OCTOBER PAYOFF')
    expect(context).toContain(JSON.stringify(westPayoff(base, {}, entry, payoffMarket(west))).slice(0, -1))
    expect(buildMonaFinancialContext({ summary, west, retirement })).toContain('Do not size an October loan')
  })
})

describe('Monthly investment and mortgage updates', () => {
  const market = payoffMarket(
    { ...west, assumptions: { ...west.assumptions, investment_return: 0.09, investment_return_basis: 'gbm-net' } },
    {
      snapshots: [
        { snapshot_date: '2026-11-01', net_worth: 3000000, fixed_income_amount: 2400000 },
        { snapshot_date: '2026-11-30', net_worth: 4000000, fixed_income_amount: 2700000 },
        { snapshot_date: '2026-12-11', net_worth: 4200000, fixed_income_amount: 2800000 },
        { snapshot_date: '2026-12-18', net_worth: 8000000, fixed_income_amount: 5600000 },
      ],
    },
    { month: '2026-11', rate: 10.6, cat: 13, lowCatRate: 9, lowCat: 10, source: 'CF303' },
  )
  it('uses the latest balance each month, separates future yield and never treats all wealth as cash', () => {
    const q = westPayoff(base, {}, undefined, market)!
    expect(market.history.map((o) => o.day)).toEqual(['2026-11-30', '2026-12-11'])
    expect(q.wealthDelta).toBe(200000)
    expect(q.values!.liquid).toBe(5800000)
    expect(q.growthScenario!.loan!).toBeLessThan(q.plan!.choice!.loan)
    expect(q.values!.rate).toBe(10.6)
    expect(q.examples!.map((row) => row.rate)).toEqual([8, 9, 10.6])
    expect(q.examples![0].payment).toBeLessThan(q.examples![1].payment)
    expect(q.loanShare).toBe(q.plan!.choice!.loan / 4200000)
    const richer = { ...base, defaults: { ...v, liquid: 6800000 } }
    expect(westPayoff(richer, {}, undefined, market)!.plan!.choice!.loan).toBeLessThan(q.plan!.choice!.loan)
    expect(westPayoff({ ...base, defaults: { ...v, liquid: 12000000 } }, {}, undefined, market)!.verdict).toBe('cash')
  })
  it('lets the written rate override the market this month and reverts to live figures next month', () => {
    const saved = { inputs: { rate: 8.75, liquid: 5900000, retirementBudget: 6000 }, date: base.asOf, verified: false }
    const q = westPayoff(base, {}, saved, market)!
    expect(q.values).toMatchObject({ rate: 8.75, liquid: 5900000 })
    const next = westPayoff({ ...base, asOf: '2027-01-14' }, {}, saved, market)!
    expect(next.fullMonths).toBe(8)
    expect(next.values).toMatchObject({ rate: 10.6, liquid: 5800000, retirementBudget: 6000 })
  })
})

describe('October cash forecast', () => {
  const trialBudget = { retirementBudget: 5000, furniture: 0 }
  const market = payoffMarket({
    ...west,
    assumptions: { ...west.assumptions, investment_return: 0.09, investment_return_basis: 'gbm-net' },
    behavioral: {
      ...west.behavioral,
      monthly_net_savings_history: [1000, 70000, 91000, 120000, -80000].map((net, i) => ({
        month: ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'][i],
        net,
        income: 200000,
        expenses: 200000 - net,
        lumps_excluded: 0,
        windfall_excluded: 0,
      })),
    },
  })
  const inputs = { additional: 50000, closing: 100000, separateReserve: 50000, fee: 1.5, insurance: 1200 }
  const record = { date: base.asOf, verified: false, inputs }
  it('reconciles liquid funds, principal, opening fees and the reserve without spending projected gains', () => {
    const q = westPayoff(base, trialBudget, record, market)!
    if (q.phase !== 'planning') throw new Error('Expected planning')
    const { plan, forecast } = q
    const loan = plan.choice!
    expect(q.verdict).toBe('borrow')
    expect(forecast.withoutGrowth).toBe(5800000 + plan.saved + 50000 - 72000 - 100000)
    expect(forecast.fee).toBeCloseTo(loan.loan * 0.015)
    expect(forecast.heldBack).toBe(plan.reserve - 50000)
    const invested = 5800000 - 72000 - 100000 - forecast.heldBack - forecast.fee
    expect(forecast.growth).toBe(Math.floor(invested * (1.09 ** (9 / 12) - 1)))
    expect(forecast.afterCosts).toBe(forecast.withoutGrowth + forecast.growth)
    expect(forecast.forPrice).toBe(Math.floor(forecast.withoutGrowth - forecast.heldBack - forecast.fee))
    expect(forecast.forPrice).toBeGreaterThanOrEqual(q.due - loan.loan)
    expect(forecast.slowerPace).toBe(forecast.withoutGrowth - (91000 - 70000) * 9)
    expect(loan.cost).toBe(Math.min(...plan.options.filter((o) => o.eligible).map((o) => o.cost)))
    expect(westPayoff(base, trialBudget, record, { ...market, gbmNet: null })!.plan).toEqual(plan)
  })
  it('distinguishes the original budget from conditional savings and sends both to Mona', () => {
    const q = westPayoff(base, {}, undefined, market)!
    expect(q.unchanged!.afterCosts).toBeLessThan(q.forecast!.afterCosts)
    const context = buildMonaFinancialContext({ summary, west, retirement, planner: { entries: [] } })
    const synced = westPayoff(base, {}, undefined, payoffMarket(west))!
    expect(context).toContain('"forecast":' + JSON.stringify(synced.forecast))
    expect(context).toContain('"unchanged":' + JSON.stringify(synced.unchanged))
  })
  it('charges a future balloon against both cash and debt, keeping ordinary payments in spending', () => {
    const payments = [...base.payments]
    payments[1] += 90000
    const q = westPayoff({ ...base, payments, balloonMonth: '2027-02', balloonAmount: 90000 }, trialBudget)!
    const plain = westPayoff(base, trialBudget)!
    expect(q.due).toBe(plain.due! - 90000)
    expect(q.forecast!.withoutGrowth).toBe(plain.forecast!.withoutGrowth - 90000)
    expect(q.plan!.choice).toEqual(plain.plan!.choice)
    expect(westPayoff({ ...base, balloonMonth: '2027-10', balloonAmount: 90000 }, trialBudget)).toEqual(plain)
  })
  it('charges an unposted current balloon once and respects a written settlement figure', () => {
    const target = { ...west, schedule: { ...west.schedule, lump_sum_month: '2026-12', lump_sum_amount: 90000 } }
    const ledger = {
      ...summary,
      year_end_goal_plan: { known_lumps: [{ month: '2026-12', amount: 90000, label: 'WEST balloon payment' }] },
    }
    const pending = householdBase(ledger, target, retirement)!
    const paid = householdBase(summary, target, retirement)!
    const q = westPayoff(pending, trialBudget)!
    const posted = westPayoff(paid, trialBudget)!
    expect(q.pendingNow).toBe(90000)
    expect(q.due).toBe(posted.due! - 90000)
    expect(q.forecast!.withoutGrowth).toBe(posted.forecast!.withoutGrowth - 90000)
    const offer = { ...record, inputs: { payoff: 7000000 } }
    expect(westPayoff(pending, trialBudget, offer)!.due).toBe(7000000)
  })
  it('checks the lowest-cost fitting term before increasing an optional retirement transfer', () => {
    const q = westPayoff(base)!
    if (q.phase !== 'planning') throw new Error('Expected planning')
    const lean = westPayoff(base, { retirementBudget: 0, furniture: 0 })!
    expect(q.plan.choice!.years).toBe(lean.plan!.choice!.years)
    const longer = q.plan.options.find((o) => o.years === q.comparison!.years)!
    expect(q.comparison!.savedCost).toBe(longer.cost - q.plan.choice!.cost)
    expect(q.comparison!.extraMonthly).toBe(q.plan.choice!.payment - longer.payment)
    expect(q.plan.retirement).toBeGreaterThan(0)
    const more = westPayoff(base, { retirementBudget: q.plan.retirement + 1, furniture: 0 })!
    expect(more.plan!.choice?.years).not.toBe(q.plan.choice!.years)
  })
  it('respects manual redemption values, the decision month and unfunded costs', () => {
    const manual = { ...record, inputs: { liquid: 40000 } }
    const q = westPayoff(base, trialBudget, manual, market)!
    expect(q.forecast!.growth).toBe(0)
    expect(q.verdict).toBe('wait')
    const decision = westPayoff({ ...base, asOf: '2027-10-01' }, {}, undefined, market)!
    expect(decision.forecast).toMatchObject({ growth: 0, slowerPace: null, afterCosts: 5800000 - 72000 - 700000 })
    expect(decision.verdict).toBe('wait')
  })
})
