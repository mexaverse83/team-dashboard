'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Calculator, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { formatMoney, formatDateShort, formatMonthLong } from '@/lib/format'
import { cashOutlook, simulate, validScenario, type Scenario, type ScenarioBase } from '@/lib/household-plan'
import { addMonthsKey } from '@/lib/dates'
import { openQuickAdd } from '../quick-add'
import type { Planner } from './use-plan'

const blank = (today: string): Scenario => ({
  amount: 0,
  term: 1,
  first: today,
  monthlyChange: 0,
  usd: 0,
  rateChange: 0,
  delay: 0,
  deliveryShift: 0,
})
export function Scenarios({ base, plan }: { base: ScenarioBase; plan: Planner }) {
  const [s, set] = useState(() => blank(base.today))
  const [label, setLabel] = useState('')
  const latest = addMonthsKey(base.today, 60) + '-01'
  const valid =
    validScenario(s) &&
    s.first >= base.today &&
    s.first <= latest &&
    (!base.west || s.deliveryShift >= -base.west.months_to_delivery)
  const r = valid ? simulate(s, base) : null
  const baseline = cashOutlook(base.entries, base.series, base.today)
  const hasSalary = base.events.some((e) => e.type === 'recurring_income' && e.amount_mxn > 0)
  const numeric = (
    key: Exclude<keyof Scenario, 'first' | 'inForecast' | 'bbva'>,
    title: string,
    min?: number,
    max?: number,
  ) => (
    <label className="plan-field">
      {title}
      <input
        type="number"
        inputMode={min == null ? 'text' : 'decimal'}
        min={min}
        max={max}
        step={['term', 'delay', 'deliveryShift'].includes(key) ? 1 : 0.01}
        value={Number.isFinite(s[key]) ? s[key] : ''}
        onFocus={(e) => e.target.select()}
        onChange={(e) =>
          set({ ...s, [key]: e.target.valueAsNumber, ...(key === 'term' ? { bbva: false, inForecast: false } : {}) })
        }
      />
    </label>
  )
  const saved = plan.entries.filter((e) => e.kind === 'scenario')
  const canRecord = s.amount > 0 && s.term === 1 && s.first === base.today
  const ask = r
    ? [
        'Compare this hypothetical with our current plan. All amounts in MXN unless marked USD.',
        'Purchase ' +
          s.amount +
          ', ' +
          s.term +
          ' payment(s) starting ' +
          s.first +
          (s.inForecast ? '. Already in our spending forecast' : '. Extra spending') +
          (s.bbva ? '. BBVA estimated payment ' + r.cashDate : '') +
          '. Monthly surplus adjustment ' +
          s.monthlyChange +
          ', USD income ' +
          s.usd +
          ' at a rate change of ' +
          s.rateChange +
          ' MXN per USD. Next salary delayed ' +
          s.delay +
          ' days. WEST delivery shift ' +
          s.deliveryShift +
          ' months.',
        'Estimated savings this month ' +
          base.savings +
          ' → ' +
          r.savings +
          '. WEST funding capacity change ' +
          (r.capacityChange ?? 'unknown') +
          '. Lowest projected free cash ' +
          (r.cash?.low ?? 'unknown') +
          '. Explain what drives the difference and what is uncertain. Do not assume a bank balance.',
      ].join(' ')
    : ''
  return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <Card className="space-y-4">
        <CardHeader
          title="Try a purchase"
          description="Compare additional spending with the household plan. Nothing posts automatically."
        />
        <div className="grid grid-cols-2 gap-3">
          {numeric('amount', 'Total price · MXN', 0)}
          {numeric('term', 'Payments · 1 to 60', 1, 60)}
          <label className="plan-field col-span-2">
            {s.term === 1 ? 'Purchase date' : 'First payment date'}
            <input
              type="date"
              min={base.today}
              max={latest}
              value={s.first}
              onChange={(e) => set({ ...s, first: e.target.value })}
            />
          </label>
        </div>
        {s.term === 1 && (
          <div className="text-sm">
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={!!s.inForecast}
                onChange={(e) => set({ ...s, inForecast: e.target.checked })}
              />
              Already in forecast spending
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5"
                checked={!!s.bbva}
                onChange={(e) => set({ ...s, bbva: e.target.checked })}
              />
              Pay with BBVA Infinite
            </label>
          </div>
        )}
        {r && (
          <div aria-live="polite" className="rounded-xl bg-surface-2 p-3 text-sm xl:hidden">
            {r.weekly != null && (
              <div className="flex justify-between">
                <span>Weekly budget left</span>
                <strong data-money>{formatMoney(r.weekly)}</strong>
              </div>
            )}
            <div className="mt-1 flex justify-between">
              <span>Monthly savings</span>
              <strong data-money>{formatMoney(r.savings)}</strong>
            </div>
          </div>
        )}
        <details className="border-y border-border">
          <summary className="cursor-pointer py-4 text-sm font-semibold">
            Income, family costs, exchange rate &amp; WEST
          </summary>
          <div className="grid gap-3 pb-4 sm:grid-cols-2">
            {numeric('monthlyChange', 'Change to monthly surplus')}
            {numeric('usd', 'Monthly income · USD', 0)}
            {numeric('rateChange', 'Change in MXN per USD')}
            {hasSalary && numeric('delay', 'First salary delay · days', 0, 90)}
            {base.west && numeric('deliveryShift', 'Delivery shift · months', -base.west.months_to_delivery, 120)}
          </div>
          <p className="pb-4 text-label text-fg-secondary">
            Enter a negative surplus change for higher costs or lower income. Changes repeat from today, then on the
            first of each month. Salary delay applies to the first scheduled paycheck.
          </p>
        </details>
        <div className="flex items-end gap-2">
          <label className="plan-field flex-1">
            Scenario name
            <input
              maxLength={80}
              value={label}
              placeholder="e.g. Refrigerator"
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <Button
            disabled={!plan.ready || !label.trim() || !r}
            onClick={async () => {
              if (
                await plan.change({
                  kind: 'scenario',
                  label: label.trim(),
                  inputs: s,
                  date: base.today,
                  id: crypto.randomUUID(),
                })
              )
                setLabel('')
            }}
          >
            Save
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              set(blank(base.today))
              setLabel('')
            }}
          >
            Reset
          </Button>
        </div>
      </Card>
      <Card className="spend-hero" aria-live="polite">
        {r ? (
          <>
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Calculator className="h-4 w-4" /> {s.term > 1 ? 'Interest-free installment' : 'Single payment'}
            </p>
            <p data-money className="num-metric mt-2 text-4xl font-semibold">
              {formatMoney(r.schedule[0].amount, { mode: 'precise' })}
            </p>
            <p className="mb-4 text-sm text-fg-secondary">
              {s.term} payment{s.term === 1 ? '' : 's'} · ends{' '}
              {formatDateShort(r.schedule.at(-1)!.date, { withYear: true })}
            </p>
            <div className="plan-row">
              <span>Projected savings this month</span>
              <strong data-money>
                {formatMoney(base.savings)} → {formatMoney(r.savings)}
              </strong>
            </div>
            <div className="plan-row">
              <span>MSI this month</span>
              <strong data-money>{formatMoney(r.msi)}</strong>
            </div>
            {r.weekly != null && (
              <div className="plan-row">
                <span>Weekly budget after one-off costs</span>
                <strong data-money>{formatMoney(r.weekly)}</strong>
              </div>
            )}
            {r.cash ? (
              <div className="plan-row">
                <span>Lowest free cash · {formatDateShort(r.cash.date)}</span>
                <strong className={r.cash.low < 0 ? 'text-negative' : ''} data-money>
                  {formatMoney(baseline?.low)} → {formatMoney(r.cash.low)}
                </strong>
              </div>
            ) : (
              <Link className="plan-row text-primary" href="/finance/plan?view=accounts">
                Confirm balances to check cash coverage →
              </Link>
            )}
            {r.cash && (
              <div className="plan-row">
                <span>Days below reserve</span>
                <strong>
                  {baseline?.daysBelow} → {r.cash.daysBelow}
                </strong>
              </div>
            )}
            {r.projectedGap != null && (
              <div className="plan-row">
                <span>Estimated WEST shortfall</span>
                <strong data-money>{formatMoney(r.projectedGap)}</strong>
              </div>
            )}
            {r.end && (
              <div className="plan-row">
                <span>Change in WEST funding by {formatMonthLong(r.end)}</span>
                <strong data-money>{formatMoney(r.capacityChange, { sign: 'always' })}</strong>
              </div>
            )}
            {s.bbva && (
              <div className="plan-row">
                <span>Estimated BBVA due date</span>
                <strong>{formatDateShort(r.cashDate, { withYear: true })}</strong>
              </div>
            )}
            {!!s.delay && (
              <div className="plan-row">
                <span>Delayed salary</span>
                <strong>{r.delayed ? formatDateShort(r.delayed) : 'No scheduled salary'}</strong>
              </div>
            )}
            <p className="mt-3 text-label leading-relaxed text-fg-secondary">
              {s.inForecast
                ? 'Already included in projected spending. Savings and cash keep the original forecast amounts and timing.'
                : 'Assumes extra spending beyond the forecast. MSI reduces monthly surplus as payments fall due.'}{' '}
              WEST uses changes to contributions through delivery, excluding investment returns. Cash covers the next{' '}
              {base.series.length} days.
            </p>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer py-3 font-medium">
                {s.bbva ? 'Charge date' : 'Payment schedule'}
              </summary>
              {r.schedule.map((p) => (
                <div key={p.date} className="plan-row">
                  <span>{formatDateShort(p.date, { withYear: true })}</span>
                  <span data-money>{formatMoney(p.amount, { mode: 'precise' })}</span>
                </div>
              ))}
            </details>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button asChild>
                <Link
                  href="/finance/ask?draft=scenario"
                  onClick={() => {
                    try {
                      sessionStorage.setItem('mona:scenario-draft', ask)
                    } catch {
                      /* Storage disabled */
                    }
                  }}
                >
                  <MessageCircle className="h-4 w-4" />
                  Ask Mona
                </Link>
              </Button>
              {canRecord && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    openQuickAdd({
                      merchant: label,
                      amount: s.amount,
                      paymentMethod: s.bbva ? 'bbva_infinite' : undefined,
                    })
                  }
                >
                  Review expense
                </Button>
              )}
              {s.term > 1 && (
                <Button asChild variant="secondary">
                  <Link href="/finance/installments">MSI plans</Link>
                </Button>
              )}
            </div>
          </>
        ) : (
          <p role="alert">Enter valid amounts, whole months and a first payment date within the next five years.</p>
        )}
      </Card>
      {saved.length > 0 && (
        <Card className="xl:col-span-2">
          <CardHeader
            title="Saved comparisons"
            description="Recalculated against today’s forecast. Select one to edit a copy."
          />
          {saved.map((e) => {
            const result = e.inputs.first >= base.today ? simulate(e.inputs, base) : null
            return (
              <div key={e.id} className="plan-row">
                <button
                  className="flex min-h-12 flex-1 items-center justify-between gap-3 text-left"
                  onClick={() => {
                    set(e.inputs)
                    setLabel(e.label)
                  }}
                >
                  <span>{e.label}</span>
                  <span data-money>{result ? formatMoney(result.savings) + ' projected savings' : 'Update dates'}</span>
                </button>
                <Button variant="ghost" disabled={!plan.ready} onClick={() => plan.change(e, true)}>
                  Remove
                </Button>
              </div>
            )
          })}
        </Card>
      )}
    </div>
  )
}
