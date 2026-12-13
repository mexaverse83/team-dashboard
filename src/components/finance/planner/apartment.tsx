'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Page, PageHeader } from '@/components/ui/page'
import { useFinanceData } from '@/hooks/use-finance-data'
import { formatDateShort, formatMoney, formatPct } from '@/lib/format'
import { mexicoCityToday } from '@/lib/dates'
import { householdBase, type HouseholdBase, type RetirementBalances } from '@/lib/family-decision'
import { PayoffMarketCard } from './payoff-market'
import type { MortgageRates } from '@/lib/mortgage-rates'
import type { NetWorthSnapshotRow } from '@/lib/net-worth-rows'
import {
  currentPayoffInputs,
  payoffMarket,
  type PayoffMarket,
  payoffId,
  payoffMonth,
  terms,
  validPayoff,
  westPayoff,
  type PayoffPlan,
  type PayoffField,
  type PayoffInputs,
} from '@/lib/west-payoff'
import type { SummaryResponse } from '@/lib/summary/types'
import type { WestProjection } from '@/lib/server/west'
import { useRefreshReport } from '../command-center/use-refresh-report'
import { readFinance, usePlan, type Planner } from './use-plan'
import { PayoffReview } from './payoff-review'

const money = (n: number) => <span data-money>{formatMoney(n)}</span>
const date = (key?: string | null) => (key ? formatDateShort(key.slice(0, 10), { withYear: true }) : 'unconfirmed')
const tracker = '/finance/investments?tab=Real%20Estate'

export function Apartment() {
  // Re-read the ledger when the CDMX day changes, including an open PWA
  // crossing into October or returning from sleep after a confirmation.
  const [day, setDay] = useState(() => mexicoCityToday())
  useEffect(() => {
    const update = () => setDay(mexicoCityToday())
    const timer = window.setInterval(update, 60000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return <ApartmentDay key={day} />
}

function ApartmentDay() {
  const summary = useFinanceData('apartment:summary', readFinance<SummaryResponse>('summary?months=3'))
  const west = useFinanceData('apartment:west', readFinance<WestProjection>('investments/west-projection'))
  const retirement = useFinanceData('apartment:retirement', readFinance<RetirementBalances>('retirement'))
  const wealth = useFinanceData(
    'apartment:wealth',
    readFinance<{ snapshots: NetWorthSnapshotRow[] }>('net-worth?days=210'),
  )
  const rates = useFinanceData('apartment:rates', readFinance<MortgageRates>('mortgage-rates'))
  const planner = usePlan()
  const queries = [summary, west, retirement, planner.query]
  useRefreshReport([...queries, wealth, rates])
  const w = west.data
  const base = w && summary.data && retirement.data && householdBase(summary.data, w, retirement.data)
  return (
    <Page className="max-w-5xl gap-4">
      <PageHeader
        title="WEST apartment"
        description="Full payoff in October 2027 · Household · MXN"
        actions={
          <Link href={tracker} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary">
            Property tracker <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        }
      />
      {queries.some((q) => q.error) ? (
        <Card role="alert">
          Couldn’t verify the latest household figures.{' '}
          <Button variant="secondary" onClick={() => queries.forEach((q) => q.refresh())}>
            Retry
          </Button>
        </Card>
      ) : [...queries, rates, wealth].some((q) => q.loading) ? (
        <Card role="status">Checking payments, balances and monthly spending…</Card>
      ) : w && w.target > 0 && w.current_status?.amount_paid >= w.target ? (
        <Card>The recorded price has been paid in full. Verify the final statement with the developer.</Card>
      ) : w && w.as_of?.slice(0, 7) > payoffMonth ? (
        <Card>
          The October 2027 decision window has passed. Reconcile any remaining balance in the property tracker.
        </Card>
      ) : !base ? (
        <Card role="alert">
          Check the WEST payment schedule, spending history, education goal and AFORE records. The October calculation
          needs all four.
        </Card>
      ) : (
        w && (
          <Payoff
            base={base}
            planner={planner}
            market={payoffMarket(w, wealth.error ? null : wealth.data, rates.error ? null : rates.data)}
          />
        )
      )}
    </Page>
  )
}

function Recommendation({ result: q }: { result: PayoffPlan }) {
  const { plan: p, values: v, forecast: cash } = q
  const choice = p.choice
  const forecast = q.phase === 'planning'
  const blocked = q.verdict === 'wait'
  return (
    <Card className="overflow-hidden" padding="none">
      <div className="grid lg:grid-cols-[1.3fr_1fr]">
        <div className="border-b border-border bg-surface-2 p-5 sm:p-6 lg:col-start-2 lg:border-b-0 lg:border-l lg:pb-4">
          <p className="text-sm font-medium">{forecast ? 'Projected October cash' : 'October cash'}</p>
          <p className="num-metric mt-1 text-3xl font-semibold">{money(cash.afterCosts)}</p>
          <p className="mt-1 text-sm leading-5 text-fg-secondary">
            {q.adjusted ? 'Under the proposed budget. ' : 'After budgeted costs. '}
            {cash.growth > 0 && <>Includes {money(cash.growth)} if GBM’s net rate holds. </>}
            {q.unchanged && <>Unchanged budget · {money(q.unchanged.afterCosts)}. </>}
            Before reserves{q.entered.closing == null ? ', closing costs' : ''} and lender fees.
          </p>
        </div>
        <div className="space-y-3 p-5 sm:p-6 lg:col-start-1 lg:row-span-2 lg:row-start-1" aria-live="polite">
          <p className="text-sm font-semibold text-primary">
            {forecast ? 'Mona’s October plan' : 'October decision'} · {date(q.asOf)}
          </p>
          <h2 className="text-[1.65rem] font-semibold leading-tight tracking-tight sm:text-3xl">
            {blocked ? (
              'Hold off on committing'
            ) : choice ? (
              <>
                {forecast ? 'Plan to borrow' : 'Borrow'} {money(choice.loan)}
              </>
            ) : (
              'Pay in cash · No loan'
            )}
          </h2>
          {blocked ? (
            <p className="text-sm leading-6">
              {p.action !== 'wait' ? (
                'Confirm the written figures and protections below before releasing cash or signing a mortgage.'
              ) : p.reason === 'bridge' ? (
                'Keep cash accessible for bills due before payoff. Renegotiate the payment schedule before signing.'
              ) : p.reason === 'monthly-gap' ? (
                <>
                  Free up {money(p.buffer - p.stressLeft)} per month to protect the family budget even before taking on
                  debt.
                </>
              ) : (
                <>
                  All cash would leave a {money(-p.cashMargin)} gap. No eligible loan protects both the reserve and
                  monthly budget. Request revised terms before signing.
                </>
              )}
            </p>
          ) : choice ? (
            <p className="leading-6">
              Use {money(p.cashTowardPrice)} of your own money. A <strong>{choice.years}-year</strong> fixed loan costs{' '}
              <strong>{money(choice.payment)} a month</strong>. Paying entirely in cash would leave you{' '}
              {money(-p.cashMargin)} short of your reserve. At {formatPct(v.rate, { decimals: 2 })}, expect{' '}
              {money(choice.cost)} in interest and charges.
              {!q.term && ' This is the lowest-cost term that fits.'}
            </p>
          ) : (
            <p>
              You can cover the full price, protect your reserve and still have {money(p.cashMargin)} left. Avoid the
              financing costs.
            </p>
          )}
          {q.comparison && !blocked && (
            <p className="text-sm leading-6">
              Compared with {q.comparison.years} years, paying {money(q.comparison.extraMonthly)} more per month saves{' '}
              {money(q.comparison.savedCost)} over the loan.
            </p>
          )}
          {q.adjusted && (
            <p className="rounded-xl bg-surface-2 p-3 text-sm leading-6">
              <strong className="block">What changes</strong>{' '}
              {p.furniture < q.plannedFurniture && <>Defer {money(q.plannedFurniture - p.furniture)} of furnishing. </>}
              {p.retirement < q.plannedRetirement && (
                <>
                  Budget {money(p.retirement)} a month for extra retirement saving,{' '}
                  {money(q.plannedRetirement - p.retirement)} below the example target.{' '}
                </>
              )}
              Keep {money(p.school)} a month for education once deposits start.
            </p>
          )}
          <p className="text-sm text-fg-secondary">
            {forecast
              ? 'Planning estimate. Confirm the payoff, costs and available cash in October.'
              : 'Recheck these figures on the day you pay.'}
          </p>
          {q.pendingNow > 0 && (
            <p className="text-sm text-warning">
              Check the {money(q.pendingNow)} WEST payment this month. We count it as pending and deduct it from both
              cash and debt.
            </p>
          )}
        </div>
        <div className="space-y-4 border-t border-border bg-surface-2 p-5 sm:p-6 lg:border-l lg:border-t-0 lg:pt-0">
          <div className="space-y-2 border-t border-border pt-3 text-sm">
            {cash.growth > 0 && (
              <div className="flex justify-between gap-2">
                <span>Cash without future gains</span>
                {money(cash.withoutGrowth)}
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span>Set aside for reserve</span>
              {money(-cash.heldBack)}
            </div>
            {cash.fee > 0 && (
              <div className="flex justify-between gap-2">
                <span>Loan opening fee</span>
                {money(-cash.fee)}
              </div>
            )}
            <div className="flex justify-between gap-2 font-semibold">
              <span>{cash.forPrice < 0 ? 'Shortfall before purchase' : 'Available for WEST'}</span>
              {money(cash.forPrice)}
            </div>
            <div className="flex justify-between gap-2">
              <span>Owed in October</span>
              {money(q.due)}
            </div>
          </div>
          {!blocked && (
            <>
              <div className="flex h-3 overflow-hidden rounded-full bg-primary" aria-hidden>
                <div className="h-full bg-positive" style={{ width: (100 * p.cashTowardPrice) / q.due + '%' }} />
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span>
                    <i className="mr-2 inline-block size-2 rounded-full bg-positive" />
                    Cash toward price
                  </span>
                  {money(p.cashTowardPrice)}
                </div>
                <div className="flex justify-between gap-2">
                  <span>
                    <i className="mr-2 inline-block size-2 rounded-full bg-primary" />
                    Mortgage
                  </span>
                  {money(choice?.loan ?? 0)}
                </div>
              </div>
            </>
          )}
          <div className="space-y-2 border-t border-border pt-3 text-sm">
            <div className="flex justify-between gap-2">
              <span>Reserve target</span>
              {money(p.reserve)}
            </div>
            <div className="flex justify-between gap-2">
              <span>Monthly room {p.action === 'wait' ? 'before loan' : ''}</span>
              {money(p.monthlyLeft)}
            </div>
            <div className="flex justify-between gap-2">
              <span>With income down {formatPct(v.stress)}</span>
              {money(p.stressLeft)}
            </div>
            {choice && !blocked && (
              <p className="text-xs leading-5 text-fg-secondary">
                That leaves {money(p.stressLeft - p.buffer)} above your monthly buffer. Recalculate with written costs
                before committing.
              </p>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}

function Breakdown({ result: q, base }: { result: PayoffPlan; base: HouseholdBase }) {
  const { plan: p, values: v } = q
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader
          title={q.phase === 'planning' ? 'From today to payoff' : 'Payoff funds'}
          description={'Keys expected ' + date(q.delivery) + ' · Separate from payoff'}
        />
        <div className="plan-row">
          <span>Balance today</span>
          {money(q.dueNow)}
        </div>
        <div className="plan-row">
          <span>Scheduled before October</span>
          {money(-q.scheduled)}
        </div>
        <div className="plan-row">
          <span>Cash available today</span>
          {money(v.liquid)}
        </div>
        <div className="plan-row">
          <span>Saving over {q.fullMonths} full months</span>
          {money(p.saved)}
        </div>
        {q.balloon > 0 && (
          <div className="plan-row">
            <span>WEST balloon paid from cash</span>
            {money(-q.balloon)}
          </div>
        )}
        {v.otherAtDelivery > 0 && (
          <div className="plan-row">
            <span>Extra funds by October</span>
            {money(v.otherAtDelivery)}
          </div>
        )}
        <div className="plan-row">
          <span>Baby bills, closing &amp; furnishing</span>
          {money(-v.babyBills - v.closing - p.furniture)}
        </div>
        <div className="plan-row font-semibold">
          <span>Before gains, reserve and loan fees</span>
          {money(p.available)}
        </div>
        {q.fullMonths > 0 && (
          <p className="mt-3 text-sm leading-6 text-fg-secondary">
            {q.values.monthlyNet === base.defaults.monthlyNet && q.values.spending === base.defaults.spending ? (
              <>
                Uses the lower of budget room and typical net savings over {base.monthsOfHistory} complete{' '}
                {base.monthsOfHistory === 1 ? 'month' : 'months'}.
              </>
            ) : (
              'Uses your adjusted income and spending.'
            )}{' '}
            {base.monthsOfHistory < 3 && 'Limited history makes this estimate less certain. '}
            {q.forecast.slowerPace != null && q.market?.lowestNet != null && (
              <>
                If every month matched your lowest recent surplus of {money(q.market.lowestNet)}, you’d have{' '}
                {money(q.forecast.slowerPace)} before gains, reserve and lender fees.
              </>
            )}
          </p>
        )}
        {q.fullMonths > 0 && (
          <p className="mt-3 text-sm leading-6 text-fg-secondary">
            {q.beforeSchoolMonths > 0 && (
              <>
                {p.monthlyBeforeLoan + p.school >= 0 ? 'Save' : 'Short by'}{' '}
                {money(Math.abs(p.monthlyBeforeLoan + p.school))} monthly for the first {q.beforeSchoolMonths} full
                months.{' '}
              </>
            )}
            {q.fullMonths > q.beforeSchoolMonths && (
              <>
                {p.monthlyBeforeLoan >= 0 ? 'Save' : 'Short by'} {money(Math.abs(p.monthlyBeforeLoan))} monthly{' '}
                {q.beforeSchoolMonths > 0 ? 'after that ' : ''}through September.{' '}
              </>
            )}
            {q.cashExtraPerMonth ? (
              <>Going loan-free would require another {money(q.cashExtraPerMonth)} per month.</>
            ) : null}
          </p>
        )}
        <details className="mt-2 text-sm text-fg-secondary">
          <summary className="cursor-pointer py-3 font-medium text-primary">What counts as cash?</summary>
          <p className="leading-6">
            The starting estimate uses GBM as of {date(base.gbmDate)}. We exclude projected gains, pending sales,
            crypto, AFORE, unconfirmed Infonavit and income during October. Regular spending stays in place. Verify net
            withdrawals and all remaining instalments.
          </p>
          <p className="mt-2 leading-6">
            Recorded emergency fund of {money(base.recordedReserve)} as of {date(base.reserveDate)}. Enter it separately
            only if it sits outside these funds.
          </p>
        </details>
      </Card>
      <Card>
        <CardHeader
          title="Cash or a mortgage?"
          description={
            formatPct(v.rate, { decimals: 2 }) + ' fixed · ' + v.reserveMonths + ' months of essential costs protected'
          }
        />
        <div className="plan-row">
          <span>All-cash surplus or shortfall</span>
          {money(p.cashMargin)}
        </div>
        {p.options.some((t) => t.loan > 0) && (
          <>
            <div className="grid grid-cols-[auto_1fr_1fr] gap-x-2 gap-y-3 border-t border-border py-4 text-right text-sm">
              <span className="text-left text-xs text-fg-secondary">Term</span>
              <span className="text-xs text-fg-secondary">Loan</span>
              <span className="text-xs text-fg-secondary">Monthly</span>
              {p.options.map((t) => (
                <div
                  key={t.years}
                  className={'contents ' + (t.years === p.choice?.years ? 'font-semibold text-primary' : '')}
                >
                  <span className="text-left">{t.years} yr</span>
                  {money(t.loan)}
                  {money(t.payment)}
                </div>
              ))}
            </div>
            <p className="text-sm leading-6 text-fg-secondary">
              {q.term
                ? 'Only the ' +
                  q.term +
                  '-year term uses your proposed offer. Other rows assume the same rate for comparison.'
                : 'We minimize interest and charges across terms that protect your cash and monthly budget.'}{' '}
              Keep at least {money(p.buffer)} per month free even after the income drop.
            </p>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer py-3 font-medium text-primary">Total costs and trade-offs</summary>
              {p.options.map((t) => (
                <div className="border-t border-border py-3" key={t.years}>
                  <p>
                    {t.years} years · {money(t.cost)} in interest and charges
                  </p>
                  <p className="mt-1 text-fg-secondary">
                    {t.cushion < 0 ? (
                      <>Reserve short by {money(-t.cushion)}</>
                    ) : t.stressLeft < p.buffer ? (
                      <>Monthly gap of {money(p.buffer - t.stressLeft)} under stress</>
                    ) : q.term && q.term !== t.years ? (
                      'Outside quoted term'
                    ) : q.maxLoan != null && t.loan > q.maxLoan ? (
                      'Above lender limit'
                    ) : (
                      'Passes both checks'
                    )}
                  </p>
                </div>
              ))}
            </details>
          </>
        )}
      </Card>
    </div>
  )
}

const groups: { title: string; hint: string; fields: Partial<Record<PayoffField, string>> }[] = [
  {
    title: 'Payoff and cash',
    hint: 'Use the seller’s written October payoff after all payments and discounts. Include only money available by settlement. Keep reserves and extra funds separate from net liquid cash.',
    fields: {
      payoff: 'Written payoff',
      liquid: 'Net liquid cash today',
      separateReserve: 'Reserve outside cash',
      additional: 'Other funds by payoff',
      closing: 'Closing, notary and taxes',
    },
  },
  {
    title: 'Family commitments',
    hint: 'These override Family decisions for this payoff only. Include the cost of overlapping housing, maintenance and childcare in monthly extras.',
    fields: {
      babyBills: 'Upcoming baby bills',
      extraMonthly: 'Monthly extras',
      furniture: 'Furnishing budget',
      retirementBudget: 'Extra retirement per month',
    },
  },
  {
    title: 'Fixed MXN mortgage offer',
    hint: 'Enter the written fixed rate and term. Include monthly insurance and any servicing charges. Enter 0 only for a confirmed zero charge.',
    fields: {
      term: 'Quoted term',
      maxLoan: 'Lender limit',
      rate: 'Annual interest %',
      cat: 'CAT %',
      fee: 'Opening fee %',
      insurance: 'Monthly charges',
    },
  },
]

function Payoff({ base, planner, market }: { base: HouseholdBase; planner: Planner; market: PayoffMarket }) {
  const saved = planner.entries.find((e) => e.kind === 'west-payoff')
  const family = planner.entries.find((e) => e.kind === 'family-decision')
  const [draft, setDraft] = useState<{ inputs: PayoffInputs; revision?: number; verified: boolean } | null>(null)
  const inputs = draft?.inputs ?? currentPayoffInputs(base.asOf, saved)
  const verified = draft?.verified ?? (saved?.date === base.asOf && saved.verified)
  const changed = !!draft && draft.revision !== planner.query.data?.revision
  const q = westPayoff(base, family?.inputs, draft ? { inputs, date: base.asOf, verified: false } : saved, market)
  function edit(next: PayoffInputs, checked = false) {
    setDraft({ inputs: next, revision: draft?.revision ?? planner.query.data?.revision, verified: checked })
  }
  async function save() {
    if (
      await planner.change({
        kind: 'west-payoff',
        id: payoffId,
        date: mexicoCityToday(),
        label: 'WEST · October 2027',
        inputs,
        verified,
      })
    )
      setDraft(null)
  }
  if (q?.phase === 'past') return <Card>The October payoff window has passed.</Card>
  const placeholders: PayoffInputs = {
    ...base.defaults,
    ...family?.inputs,
    payoff: q?.due,
    liquid: base.defaults.liquid,
    separateReserve: 0,
    additional: 0,
    rate: market.rates.rate,
    fee: 0,
    insurance: 0,
    cat: 0,
    retirementBudget: q?.plannedRetirement,
  }
  return (
    <>
      {q ? (
        <>
          <Recommendation result={q} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <a href="#payoff-inputs" className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary">
              Check figures and bank offer <ChevronDown className="size-4" aria-hidden />
            </a>
            <span className="text-fg-secondary">
              {draft
                ? 'Unsaved preview'
                : saved
                  ? 'Shared figures · ' + date(saved.date)
                  : 'Based on household records'}
            </span>
          </div>
          {saved && saved.date.slice(0, 7) !== base.asOf.slice(0, 7) && (
            <p className="text-sm text-fg-secondary">
              A new month has started. Recheck your payoff, available cash and offer.
            </p>
          )}
          {q.missing.length > 0 && (
            <p className="text-sm leading-6 text-warning">
              {q.phase === 'decision' ? 'Still needed' : 'To confirm in October'} · {q.missing.join(' · ')}.
              {inputs.closing == null && ' Closing costs are excluded.'}
              {q.plan.choice &&
                (inputs.fee == null || inputs.insurance == null) &&
                ' Missing lender charges are modeled at zero.'}
            </p>
          )}
          <PayoffReview
            key={[
              planner.query.data?.revision,
              q.due,
              q.values.liquid,
              q.plan.saved,
              q.forecast.afterCosts,
              q.forecast.forPrice,
              q.plan.choice?.loan,
              q.values.rate,
              q.verdict,
            ].join('-')}
            disabled={!!draft || !planner.ready}
          />
          <PayoffMarketCard result={q} base={base} />
          <Breakdown result={q} base={base} />
        </>
      ) : (
        <Card role="alert">Check the payment schedule and entered amounts. Clear a field to restore its estimate.</Card>
      )}
      <Card id="payoff-inputs" className="scroll-mt-24">
        <CardHeader
          title="Figures for October"
          description="Blank fields follow estimates or stay unconfirmed. Save to share changes with both household members and Mona."
        />
        <p className="mb-3 text-sm text-fg-secondary">
          The payoff, cash amounts and bank terms reset each month to follow new balances and rates. Your family budget
          stays in place.
        </p>
        {q?.adjusted && (
          <Button
            variant="secondary"
            className="mb-3 min-h-11"
            onClick={() => edit({ ...inputs, furniture: q.plan.furniture, retirementBudget: q.plan.retirement })}
          >
            Try the proposed budget
          </Button>
        )}
        {groups.map((g) => (
          <details key={g.title} className="border-t border-border">
            <summary className="cursor-pointer py-4 text-sm font-semibold">{g.title}</summary>
            <p className="mb-4 text-sm text-fg-secondary">{g.hint}</p>
            <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(g.fields) as PayoffField[]).map((field) => {
                const update = (value: string) => {
                  const next = { ...inputs }
                  if (value === '') delete next[field]
                  else next[field] = Number(value)
                  edit(next)
                }
                return (
                  <label className="plan-field" key={field}>
                    {g.fields[field]}
                    {field === 'term' ? (
                      <select value={inputs.term ?? ''} onChange={(e) => update(e.target.value)}>
                        <option value="">Compare all terms</option>
                        {terms.map((y) => (
                          <option key={y} value={y}>
                            {y} years
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={inputs[field] ?? ''}
                        placeholder={placeholders[field] == null ? 'Unconfirmed' : String(placeholders[field])}
                        onChange={(e) => update(e.target.value)}
                        aria-invalid={inputs[field] != null && !validPayoff({ [field]: inputs[field] })}
                        className="aria-invalid:outline aria-invalid:outline-negative"
                      />
                    )}
                  </label>
                )
              })}
            </div>
          </details>
        ))}
        <div className="border-t border-border py-4 text-sm leading-6">
          <p>
            Before paying, have an independent notary check title, delivery protections and the written payoff. Confirm
            October disbursement with the lender.
          </p>
          {q?.phase === 'decision' && (
            <label className="mt-3 flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                className="mt-1 size-5 shrink-0"
                checked={verified}
                onChange={(e) => edit(inputs, e.target.checked)}
              />
              I checked today’s balances, family commitments, costs, seller protections and any required lender terms.
              This confirmation expires tomorrow.
            </label>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={!draft || !q || !planner.ready || changed}>
            Save October plan
          </Button>
          <Button variant="secondary" onClick={() => edit({})}>
            Use estimates
          </Button>
          {draft && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Discard edits
            </Button>
          )}
        </div>
        <p role="status" className="mt-2 text-sm text-fg-secondary">
          {changed
            ? 'The shared plan changed. Discard edits and review the latest figures.'
            : draft && !planner.message.startsWith('Saved')
              ? planner.message
              : draft
                ? 'Preview only. Save to update the recommendation.'
                : planner.message}
        </p>
        <Link
          href="/finance/decisions"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-primary"
        >
          Adjust income, spending and family goals →
        </Link>
      </Card>
    </>
  )
}
