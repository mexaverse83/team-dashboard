'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Page, PageHeader } from '@/components/ui/page'
import { useFinanceData } from '@/hooks/use-finance-data'
import { mexicoCityToday } from '@/lib/dates'
import { formatDateShort, formatMoney } from '@/lib/format'
import {
  benchmark,
  compareFamily,
  decisionId,
  householdBase,
  mexicoSources,
  stagedFamily,
  validOverrides,
  type Field,
  type HouseholdBase,
  type Overrides,
  type RetirementBalances,
} from '@/lib/family-decision'
import type { WestProjection } from '@/lib/server/west'
import type { SummaryResponse } from '@/lib/summary/types'
import { useRefreshReport } from '../command-center/use-refresh-report'
import { readFinance, usePlan, type Planner } from './use-plan'

const date = (key?: string | null) => (key ? formatDateShort(key.slice(0, 10), { withYear: true }) : 'unconfirmed')
const money = (n: number) => <span data-money>{formatMoney(n)}</span>
const source = (id: keyof typeof mexicoSources, label: string) => (
  <a className="text-primary underline underline-offset-2" href={mexicoSources[id]} target="_blank" rel="noreferrer">
    {label}
    <ArrowUpRight className="inline h-3 w-3" aria-hidden />
  </a>
)

const groups: { title: string; hint: string; fields: Partial<Record<Field, string>> }[] = [
  {
    title: 'Cash & closing costs',
    hint: 'Start with GBM. Replace it with what you can withdraw after tax and fees. Add a reserve only if held separately. Include only confirmed extra funds. Check the seller’s payoff statement.',
    fields: {
      liquid: 'Liquid today',
      separateReserve: 'Separate reserve',
      otherAtDelivery: 'Extra at delivery',
      closing: 'Notary, taxes & closing',
      furniture: 'Move & furnishing',
      babyBills: 'Upcoming baby bills',
      discount: 'Written early discount',
      safeYield: 'Net alternative yield %',
    },
  },
  {
    title: 'Bank offer',
    hint: 'Use a fixed MXN offer. Enter fees paid at signing and constant monthly insurance or admin charges. CAT is for comparing quotes. Set the loan to zero for automatic sizing.',
    fields: {
      rate: 'Nominal annual rate %',
      cat: 'CAT % for reference',
      fee: 'Opening fee %',
      insurance: 'Monthly loan extras',
      loan: 'Test a loan amount',
    },
  },
  {
    title: 'Monthly budget',
    hint: 'Spending includes existing obligations. Include childcare, maintenance, property tax, other savings and any costs missing from that baseline in extras. Essentials are part of spending.',
    fields: {
      monthlyNet: 'Take-home income',
      spending: 'Usual spending',
      essentials: 'Essential spending',
      extraMonthly: 'New monthly costs',
      reserveMonths: 'Reserve months (3–24)',
      stress: 'Income drop %',
      bufferPct: 'Keep free % of income',
    },
  },
  {
    title: 'Education',
    hint: 'Use future tuition pesos and a net nominal return after fees and tax. Avoid counting a balance already used for WEST.',
    fields: {
      schoolTarget: 'Future tuition goal',
      schoolBalance: 'Already invested',
      schoolMonths: 'Months of deposits',
      schoolReturn: 'Net annual return %',
    },
  },
  {
    title: 'Retirement',
    hint: 'Use today’s pesos. Enter the monthly spending gap after independent pensions, excluding income from the balances below. Include payroll deposits only if already outside take-home pay. Clear your transfer to calculate the full target.',
    fields: {
      retirementSpend: 'Monthly spending gap',
      retirementYears: 'Years until retirement',
      drawYears: 'Years in retirement',
      retirementBalance: 'Invested for retirement',
      payroll: 'Monthly payroll deposits',
      realReturn: 'Net real return %',
      retirementBudget: 'Your monthly transfer',
    },
  },
]

export function FamilyDecision() {
  const summary = useFinanceData('family:summary', readFinance<SummaryResponse>('summary?months=3'))
  const west = useFinanceData('family:west', readFinance<WestProjection>('investments/west-projection'))
  const retirement = useFinanceData('family:retirement', readFinance<RetirementBalances>('retirement'))
  const plan = usePlan()
  const queries = [summary, west, retirement, plan.query]
  useRefreshReport(queries)
  const base = summary.data && west.data && retirement.data && householdBase(summary.data, west.data, retirement.data)
  return (
    <Page className="max-w-5xl gap-4">
      <PageHeader title="Family decisions" description="Education · Retirement · Alternative delivery scenario · MXN" />
      <Link href="/finance/apartment" className="rounded-xl border border-border bg-surface p-4 text-sm">
        <strong className="text-primary">Open the October 2027 WEST payoff →</strong>
        <span className="mt-1 block text-fg-secondary">This page compares waiting until delivery. Your October plan uses the same household budget with an earlier cutoff.</span>
      </Link>
      {queries.some((q) => q.error) ? (
        <Card role="alert">
          Couldn’t verify your household data.{' '}
          <Button variant="secondary" onClick={() => queries.forEach((q) => q.refresh())}>
            Retry
          </Button>
        </Card>
      ) : queries.some((q) => q.loading) ? (
        <Card role="status">Checking balances and payments…</Card>
      ) : !base ? (
        <Card>
          Check the WEST schedule, spending history, education goal and AFORE balances before comparing loans.
        </Card>
      ) : (
        <Decision base={base} plan={plan} />
      )}
    </Page>
  )
}

function Decision({ base, plan }: { base: HouseholdBase; plan: Planner }) {
  const saved = plan.entries.find((e) => e.kind === 'family-decision')
  const [draft, setDraft] = useState<{ edits: Overrides; revision?: number } | null>(null)
  const edits = draft?.edits ?? saved?.inputs ?? {}
  const changed = draft && draft.revision !== plan.query.data?.revision
  const v = { ...base.defaults, ...edits }
  const result = compareFamily(base, v)
  const staged = stagedFamily(base, v)
  const edit = (next: Overrides) => setDraft({ edits: next, revision: draft?.revision ?? plan.query.data?.revision })
  const save = async () => {
    const success = await plan.change({
      kind: 'family-decision',
      label: 'Family decisions',
      date: mexicoCityToday(),
      inputs: edits,
      id: decisionId,
    })
    if (success) setDraft(null)
  }
  const ask =
    'What should we do about WEST? Compare early payoff, cash at delivery and a mortgage, then show how much we could invest each month for education and retirement in Mexico. Use our saved family decision if available.'
  const insuranceMissing = edits.insurance == null || edits.fee == null
  return (
    <>
      {result ? (
        <Card className="space-y-4">
          <div aria-live="polite">
            <p className="text-sm font-medium text-fg-secondary">Delivery · {date(base.delivery)} · Estimate</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
              {result.path === 'cash' ? (
                'Cash at delivery passes both checks'
              ) : result.path === 'mortgage' ? (
                <>
                  Compare a {money(result.best!.loan)} loan over {result.best!.years} years
                </>
              ) : result.path === 'bridge' ? (
                'Cover bills before delivery first'
              ) : result.path === 'monthly-gap' ? (
                'The monthly plan needs more room'
              ) : (
                'No tested loan covers both needs'
              )}
            </h2>
            <p className="mt-2 text-sm leading-6 text-fg-secondary">
              {result.path === 'cash' ? (
                <>You could keep {money(result.cashMargin)} beyond the reserve and avoid mortgage interest.</>
              ) : result.path === 'mortgage' ? (
                <>
                  The shortest term that fits costs {money(result.best!.payment)} a month. After a {v.stress}% income
                  drop you’d have {money(result.best!.stressLeft)} left each month.
                </>
              ) : result.path === 'monthly-gap' ? (
                <>
                  With income down {v.stress}%, you’d need {money(-result.room)} more each month to keep{' '}
                  {money(result.buffer)} free before a mortgage.
                </>
              ) : result.path === 'bridge' ? (
                'Current funds and projected saving may fall short of upcoming costs before you can draw a mortgage.'
              ) : (
                <>
                  At 20 years the monthly budget allows up to {money(result.terms[3].maxAffordable)} of debt. Check the
                  loan amount and upfront costs.
                </>
              )}
            </p>
          </div>
          {staged && !['cash', 'mortgage'].includes(result.path) && (
            <div className="rounded-xl bg-surface-2 p-4 text-sm leading-6">
              <strong>{v.furniture ? 'What if furnishing waits?' : 'Try a smaller retirement transfer'}</strong>
              <p>
                Keep {money(result.school)} a month for education and try {money(staged.retirementBudget)} for
                retirement.{' '}
                {staged.loan ? (
                  <>
                    A {money(staged.loan)} loan over {staged.years} years would cost {money(staged.payment)} a month.
                  </>
                ) : (
                  'Cash at delivery could work.'
                )}{' '}
                That leaves {money(staged.stressLeft)} monthly after the income drop.
              </p>
              <p className="mt-1 text-fg-secondary">
                This leaves {money(Math.max(0, result.retirementNeeded - staged.retirementBudget))} a month unfunded
                toward the example retirement target.
              </p>
              <Button
                className="mt-2"
                variant="secondary"
                onClick={() => edit({ ...edits, furniture: 0, retirementBudget: staged.retirementBudget })}
              >
                Try this split
              </Button>
            </div>
          )}
          <p className="text-sm text-warning">
            Confirm cash and written terms.
            {edits.closing == null && ' Add closing costs.'}
            {insuranceMissing && ' Check loan charges.'}
            {edits.rate == null && ' Rate based on October 2026 data.'}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild>
              <a href="#assumptions">Adjust figures</a>
            </Button>
            <Button asChild variant="secondary">
              <Link href={'/finance/ask?prompt=' + encodeURIComponent(ask)}>Ask Mona</Link>
            </Button>
            <span className="text-xs text-fg-secondary">
              {draft
                ? 'Save edits below to share them with Mona.'
                : saved
                  ? 'Shared scenario · ' + date(saved.date)
                  : 'Using household data and example assumptions'}
            </span>
          </div>
        </Card>
      ) : (
        <Card role="alert">
          Check the highlighted figures. Essentials must fit within spending and the loan or discount cannot exceed the
          corresponding balance.
        </Card>
      )}

      {result && (
        <>
          <Card>
            <CardHeader
              title="What would paying cash leave?"
              description="Negative amounts show how much you’d be short after protecting the reserve."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { label: 'Pay today', due: base.dueNow - v.discount, margin: result.earlyMargin },
                { label: 'Pay at delivery', due: base.due, margin: result.cashMargin },
              ].map((item) => (
                <div key={item.label} className="border-l-2 border-primary pl-3">
                  <p className="text-sm">
                    {item.label} · {money(item.due)} due
                  </p>
                  <p className={'num-metric text-2xl ' + (item.margin < 0 ? 'text-negative' : 'text-positive')}>
                    {money(item.margin)}
                  </p>
                </div>
              ))}
            </div>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer py-3 font-medium text-primary">How cash and reserves add up</summary>
              <div className="plan-row">
                <span>Liquid estimate today</span>
                {money(v.liquid)}
              </div>
              <div className="plan-row">
                <span>Baby bills, closing &amp; furnishing</span>
                {money(-v.babyBills - v.closing - v.furniture)}
              </div>
              <div className="plan-row">
                <span>Estimated savings before delivery</span>
                {money(result.saved)}
              </div>
              <div className="plan-row">
                <span>Other confirmed funds at delivery</span>
                {money(v.otherAtDelivery)}
              </div>
              <div className="plan-row">
                <span>Reserve still needed from this cash</span>
                {money(Math.max(0, result.floor - v.separateReserve))}
              </div>
              <p className="mt-2 leading-6 text-fg-secondary">
                We count only full intervening months, keep recurring spending in place and assume no GBM growth. We
                exclude pending sales, crypto, AFORE and unconfirmed Infonavit. Verify any balloon payment with the
                developer.
              </p>
              {result.discountNeeded != null && (
                <p className="mt-2 leading-6">
                  At {v.safeYield}% net yield, an early discount of {money(result.discountNeeded)} covers the estimated
                  time value of scheduled payments. Confirm delivery and title protections with an independent notary
                  before paying early.
                </p>
              )}
            </details>
          </Card>
          <Card>
            <CardHeader
              title="How much to borrow"
              description={`Fixed MXN · ${v.rate}% nominal · ${v.cat ? v.cat + '% CAT' : 'CAT pending'} · ${v.reserveMonths} months of essentials including the loan`}
            />
            <p className="mb-3 text-sm text-fg-secondary">
              To pass, a loan must protect your reserve and leave {money(result.buffer)} free each month after a {v.stress}% income drop.
              Expand a term for total costs.
            </p>
            {result.terms.map((t) => (
              <div key={t.years} className="border-t border-border">
                <details className="text-sm">
                  <summary className="flex cursor-pointer items-center justify-between gap-1 py-3">
                    <span className="w-14 shrink-0 font-semibold">{t.years} yr</span>
                    <span className="flex-1">
                      {money(t.loan)}
                      <small className="block text-xs text-fg-secondary">Loan</small>
                    </span>
                    <span className="flex-1 text-right">
                      {money(t.payment)}
                      <small className="block text-xs text-fg-secondary">Monthly</small>
                    </span>
                    <ChevronDown className="ml-1 h-4 w-4 shrink-0" aria-hidden />
                  </summary>
                  <div className="plan-row">
                    <span>Interest</span>
                    {money(t.interest)}
                  </div>
                  <div className="plan-row">
                    <span>Interest, fee &amp; monthly extras</span>
                    {money(t.cost)}
                  </div>
                  <div className="plan-row">
                    <span>Total paid to lender</span>
                    {money(t.loan + t.cost)}
                  </div>
                  <div className="plan-row">
                    <span>Left after reserve</span>
                    {money(t.cushion)}
                  </div>
                  <div className="plan-row">
                    <span>Monthly room</span>
                    {money(t.monthlyLeft)}
                  </div>
                  <div className="plan-row">
                    <span>After {v.stress}% income drop</span>
                    {money(t.stressLeft)}
                  </div>
                </details>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <div
                    className={'h-full rounded-full ' + (t.fits ? 'bg-positive' : 'bg-primary')}
                    style={{
                      width: (100 * t.payment) / Math.max(1, ...result.terms.map((term) => term.payment)) + '%',
                    }}
                  />
                </div>
                <p className={'pb-3 pt-1.5 text-xs ' + (t.fits ? 'text-positive' : 'text-fg-secondary')}>
                  {t.fits ? (
                    'Fits both checks'
                  ) : t.cushion < 0 ? (
                    <>Reserve short by {money(-t.cushion)}</>
                  ) : t.stressLeft < result.buffer ? (
                    <>Monthly gap under stress of {money(result.buffer - t.stressLeft)}</>
                  ) : (
                    'No loan needed'
                  )}
                </p>
              </div>
            ))}
            <p className="mt-2 text-sm leading-6 text-fg-secondary">
              {source('banxico', 'Banxico')} reported a {benchmark.rate}% average rate and {benchmark.cat}% average CAT
              for its standard 15-year fixed mortgage example in {benchmark.period} (table 10). Compare actual CAT,
              fees, insurance, lending limits and prepayment rules with {source('mortgages', 'CONDUSEF')}. A lender must
              confirm eligibility.
            </p>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader title="Education" description="Monthly deposit · Future tuition in nominal pesos" />
              <p className="num-metric text-2xl">{money(result.school)}</p>
              <p className="mt-2 text-sm leading-6">
                Your existing plan is {money(base.schoolPlan)} a month from {base.schoolStart}. For{' '}
                {money(v.schoolTarget)} over {v.schoolMonths} deposits, we modeled {v.schoolReturn}% net. At 0% you’d
                need {money(result.schoolAtZero)}.
              </p>
              <p className="mt-3 text-sm leading-6 text-fg-secondary">
                Keep birth costs accessible. Once you have a CURP, compare {source('children', 'cetesdirecto Niños')}.
                Match CETES maturities to near expenses. For later tuition, compare {source('bonds', 'UDIBONOS')} and
                diversified funds. Selling early can mean a loss.
              </p>
            </Card>
            <Card>
              <CardHeader title="Retirement" description="Extra monthly transfer · Today’s pesos" />
              <p className="num-metric text-2xl">{money(result.retirement)}</p>
              <p className="mt-2 text-sm leading-6">
                The example target needs {money(result.retirementNeeded)} monthly beyond payroll. At 0% real return it
                needs {money(result.retirementAtZero)}.
                {result.retirement < result.retirementNeeded && (
                  <> Your transfer falls short by {money(result.retirementNeeded - result.retirement)} a month.</>
                )}
              </p>
              <p className="mt-3 text-sm leading-6 text-fg-secondary">
                Example horizon of {v.retirementYears} years at {v.realReturn}% after inflation, then {v.drawYears}{' '}
                years at zero real growth. Raise deposits with inflation. Check each pension regime with{' '}
                {source('retirement', 'CONSAR (IMSS)')}. Compare voluntary AFORE and PPR fees, tax eligibility and{' '}
                {source('withdrawals', 'withdrawal rules')}.
              </p>
            </Card>
          </div>
        </>
      )}
      <Card id="assumptions" className="scroll-mt-24">
        <CardHeader
          title="Your figures"
          description="Edit any assumption. Saving shares only your overrides with the household and Mona. Other figures keep following your records."
        />
        <p className="mb-3 text-sm leading-6 text-fg-secondary">
          GBM estimate based on {date(base.gbmDate)}. Recorded reserve {money(base.recordedReserve)} as of{' '}
          {date(base.reserveDate)}. We count it separately only when you enter it. {source('reserve', 'CONDUSEF')}{' '}
          suggests 3–6 months. AFORE updates · {base.aforeDates.map(date).join(' / ')}. Spending history ·{' '}
          {base.monthsOfHistory} months.
        </p>
        {groups.map((group) => (
          <details key={group.title} className="border-t border-border">
            <summary className="cursor-pointer py-4 text-sm font-semibold">{group.title}</summary>
            <p className="mb-4 text-sm text-fg-secondary">{group.hint}</p>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(group.fields) as Field[]).map((field) => (
                <label key={field} className="plan-field">
                  {group.fields[field]}
                  <input
                    type="number"
                    step="any"
                    value={Number.isFinite(v[field]) ? v[field] : ''}
                    placeholder={field === 'retirementBudget' ? 'Full target' : ''}
                    aria-invalid={
                      !validOverrides({ [field]: v[field] ?? 0 }) ||
                      (field === 'loan' && v.loan > base.due) ||
                      (field === 'discount' && v.discount > base.dueNow) ||
                      (field === 'essentials' && v.essentials > v.spending)
                    }
                    className="aria-invalid:outline aria-invalid:outline-negative"
                    onChange={(e) => {
                      const next = { ...edits, [field]: e.target.valueAsNumber }
                      if (field === 'retirementBudget' && !e.target.value) delete next.retirementBudget
                      edit(next)
                    }}
                  />
                </label>
              ))}
            </div>
          </details>
        ))}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={!draft || !result || !plan.ready || !!changed} onClick={save}>
            Save for both of us
          </Button>
          <Button variant="secondary" onClick={() => edit({})}>
            Use defaults
          </Button>
          {draft && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Discard edits
            </Button>
          )}
        </div>
        <p className="mt-2 text-sm text-fg-secondary" role="status">
          {changed
            ? 'Shared figures changed. Discard edits and review the current plan.'
            : draft
              ? plan.message && !plan.message.startsWith('Saved')
                ? plan.message
                : 'Preview only. No money will move.'
              : plan.message}
        </p>
      </Card>
    </>
  )
}
