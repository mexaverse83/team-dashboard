import { describe, expect, it } from 'vitest'
import {
  availableCash,
  cashOutlook,
  paymentSchedule,
  projectCapital,
  simulate,
  validEntry,
  type PlanEntry,
  type Scenario,
  type ScenarioBase,
} from '@/lib/household-plan'
import { buildVariable } from '@/lib/summary/activity'
import { buildDeterministicBrief } from '@/lib/deterministic-brief'

const today = '2026-12-11'
const account: PlanEntry = { kind: 'account', id: 'a', date: today, label: 'Checking', balance: 1000, protected: 300 }
const payment: PlanEntry = { kind: 'payment', id: 'b', date: today, label: 'Bill', amount: 400 }
const entries = [account, payment]
const scenario: Scenario = {
  amount: 450,
  term: 1,
  first: today,
  monthlyChange: 0,
  usd: 0,
  rateChange: 0,
  deliveryShift: 0,
  delay: 0,
}
const base: ScenarioBase = {
  today,
  entries,
  savings: 2000,
  weekly: 600,
  through: '2026-12-13',
  msi: 300,
  west: { months_to_delivery: 2, capacity_target: 1000 },
  events: [{ type: 'recurring_income', date: '2026-12-12', amount_mxn: 4000 }],
  series: [
    { date: today, net: -100, running_balance: -100 },
    { date: '2026-12-12', net: 4000, running_balance: 3900 },
  ],
}
describe('household decisions', () => {
  it('keeps monthly and weekly figures distinct in both languages, including overspending', () => {
    for (const spent of [0, 4700]) {
      const variable = buildVariable(
        [{ category: 'Groceries', budget: 4200, spent }] as Parameters<typeof buildVariable>[0],
        { today, dayOfWeek: 5, daysInMonth: 31, dayOfMonth: 11 },
      )
      expect(variable).toMatchObject({
        left: 4200 - spent,
        days_left: 21,
        week_days_left: 3,
        week_left: spent ? -500 : 600,
        through_date: '2026-12-13',
      })
      for (const lang of ['es', 'en'] as const) {
        const brief = buildDeterministicBrief({ variable }, { lang, now: new Date('2026-12-11T18:00:00Z') })
        expect(brief.week.left).toBe(spent ? -500 : 600)
      }
    }
  })
  it('holds back coverage without current confirmations and valid dates', () => {
    expect(availableCash([], today)).toBeNull()
    expect(availableCash(entries, '2026-12-12')).toBeNull()
    expect(cashOutlook(entries, base.series.slice(1), today)).toBeNull()
    expect(validEntry({ ...account, protected: 1001 })).toBe(false)
    expect(validEntry({ ...account, date: '2026-02-29' })).toBe(false)
    expect(validEntry({ ...payment, amount: 0 })).toBe(false)
    expect(
      validEntry({ kind: 'scenario', date: today, id: 'z', label: 'Zero', inputs: { ...scenario, term: 0 } }),
    ).toBe(false)
  })
  it('subtracts the reserve and planned bills once and leaves the baseline untouched', () => {
    expect(cashOutlook(entries, base.series, today)).toMatchObject({ date: today, low: 200, balance: 4200 })
    expect(simulate(scenario, base)).toMatchObject({
      savings: 1550,
      weekly: 150,
      msi: 300,
      capacityChange: -450,
      cash: { low: -250, balance: 3750 },
    })
    expect(base.series[0].net).toBe(-100)
  })
  it('moves income across the month boundary and includes FX changes and delivery timing', () => {
    expect(
      simulate({ ...scenario, amount: 0, usd: 100, rateChange: -2, delay: 21, deliveryShift: 1 }, base),
    ).toMatchObject({
      savings: -2200,
      delayed: '2027-01-02',
      cash: { balance: 0 },
      capacityChange: 200,
      end: '2027-03',
    })
  })
  it('splits centavos exactly, clamps February and restores the original day', () => {
    expect(paymentSchedule({ ...scenario, amount: 100, term: 3, first: '2027-01-31' })).toEqual([
      { date: '2027-01-31', amount: 33.34 },
      { date: '2027-02-28', amount: 33.33 },
      { date: '2027-03-31', amount: 33.33 },
    ])
    expect(simulate({ ...scenario, term: 3, first: '2027-01-31' }, base)).toMatchObject({
      weekly: 600,
      savings: 2000,
      capacityChange: -300,
    })
  })
  it('respects already forecast spending and keeps card settlement separate from purchase date', () => {
    const expected = simulate({ ...scenario, inForecast: true }, base)
    expect(expected).toMatchObject({ weekly: 150, savings: 2000, cash: { low: 200 } })
    expect(simulate({ ...scenario, bbva: true }, base)).toMatchObject({
      weekly: 150,
      savings: 1550,
      cashDate: '2027-01-29',
      cash: { low: 200 },
    })
  })
  it('separates deposits and real growth and records the first target month', () => {
    expect(projectCapital(100, 10, 0, 2, 300)).toMatchObject({ annual: [100, 220, 340], growth: 0, reached: 20 })
    expect(projectCapital(100, 0, 5, 1, 200).value).toBeCloseTo(105)
  })
})
