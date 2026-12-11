'use client'
import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useFinanceData } from '@/hooks/use-finance-data'
import { Page, PageHeader } from '@/components/ui/page'
import { Card, CardHeader } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { BillsTimeline, type ForecastEvent } from '../bills-timeline'
import { ForecastChart } from '../forecast-chart'
import { formatMoney, formatMonthLong } from '@/lib/format'
import { OWNERS } from '@/lib/owners'
import { mexicoCityToday } from '@/lib/dates'
import { primaryFinanceSections } from '@/lib/finance-navigation'
import type { SummaryResponse } from '@/lib/summary/types'
import type { Forecast } from '../command-center/types'
import { useRefreshReport } from '../command-center/use-refresh-report'
import { plannedPayments, plannedSeries } from '@/lib/household-plan'
import { useThemePreference } from '@/components/ui/theme-toggle'
import type { Payment } from '@/lib/payment-board'
import { PaymentBoard } from './payment-board'
import { CalendarGrid } from './calendar-grid'
import { Accounts } from './accounts'
import { Coverage } from './coverage'
import { Scenarios } from './scenarios'
import { Review } from './review'
import { readFinance, usePlan } from './use-plan'

const standardTabs = { month: 'Month', calendar: 'Calendar', scenarios: 'Scenarios', accounts: 'Accounts', review: 'Review' }
export function PlanClient({ view }: { view?: string }) {
  const [theme] = useThemePreference()
  const board = theme === 'board'
  const tabs = board ? { payments: 'Payments', ...standardTabs } : standardTabs
  const active = view && Object.hasOwn(tabs, view) ? view : board ? 'payments' : 'month'
  const showPayments = active === 'payments'
  const path = showPayments ? 'forecast?days=31&payments=1' : 'forecast?days=30'
  const q = useFinanceData(showPayments ? null : 'plan:summary', readFinance<SummaryResponse>('summary'))
  const f = useFinanceData('plan:' + path, readFinance<Forecast & { payments?: Payment[] }>(path))
  const plan = usePlan()
  useRefreshReport(showPayments ? [f, plan.query] : [q, f, plan.query])
  const [filter, setFilter] = useState('all')
  const today = mexicoCityToday()
  const summary = q.data
  const forecast = f.data
  const confirmedEntries = plan.query.error ? [] : plan.entries
  const events: ForecastEvent[] = [...(forecast?.events ?? []), ...plannedPayments(confirmedEntries)]
  const series = plannedSeries(confirmedEntries, forecast?.series ?? [])
  const shown = events.filter((e) => filter === 'all' || (filter === 'in' ? e.amount_mxn > 0 : e.amount_mxn < 0))
  const v = summary?.variable
  const mp = summary?.month_projection
  const west = summary?.west_plan
  const loading = showPayments
    ? f.loading || plan.query.loading
    : active !== 'accounts' && (!summary || !forecast) && (q.loading || f.loading)
  const links = primaryFinanceSections.find((s) => s.label === 'Plan')!.items.slice(1)
  return (
    <Page>
      <PageHeader
        title="Household plan"
        description={formatMonthLong(today.slice(0, 7)) + ' · ' + OWNERS.join(' + ')}
      />
      <nav
        aria-label="Planning views"
        className="plan-tabs flex justify-between border-b border-border pb-2 sm:justify-start sm:gap-2"
      >
        {Object.entries(tabs).map(([id, title]) => (
          <Link
            key={id}
            aria-current={active === id ? 'page' : undefined}
            href={'/finance/plan?view=' + id}
            className={
              'flex min-h-11 items-center rounded-xl px-1 text-xs min-[370px]:px-1.5 min-[370px]:text-[13px] sm:px-3 sm:text-sm font-semibold ' +
              (active === id ? 'bg-positive-bg text-positive' : 'text-fg-secondary hover:bg-surface-2')
            }
          >
            {title}
          </Link>
        ))}
      </nav>
      {plan.query.error && (
        <p className="text-sm text-warning" role="alert">
          Shared planning is unavailable. Saved balances and changes need a connection to the household plan.{' '}
          <button className="underline" onClick={() => plan.query.refresh()}>
            Retry
          </button>
        </p>
      )}
      {plan.message && (
        <p role="status" className="text-sm">
          {plan.message}
        </p>
      )}
      {(q.error || f.error) && (
        <ErrorState
          compact
          title="Some figures are unavailable"
          body="Any previous figures shown may be stale."
          onRetry={() => {
            void q.refresh()
            void f.refresh()
          }}
        />
      )}
      {showPayments && forecast && !f.error && !plan.query.error && !loading && (
        forecast.payments
          ? <PaymentBoard payments={forecast.payments} today={today} entries={confirmedEntries} />
          : <ErrorState compact title="Payments unavailable" onRetry={() => void f.refresh()} />
      )}
      {active === 'accounts' && <Accounts plan={plan} forecast={f.error ? undefined : forecast} today={today} />}
      {loading && (
        <div aria-label="Loading plan" className="h-60 animate-pulse rounded-2xl bg-surface" />
      )}
      {active === 'month' && summary && mp && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="spend-hero">
              <p className="text-sm font-medium">Projected monthly savings</p>
              <p className="num-metric mb-4 mt-1 text-4xl font-semibold" data-money>
                {formatMoney(mp.projected_savings)}
              </p>
              <Link className="plan-row" href="/finance/income">
                <span>Expected income</span>
                <span data-money>{formatMoney(mp.expected_income)}</span>
              </Link>
              <Link className="plan-row" href="/finance/budgets">
                <span>Forecast spending</span>
                <span data-money>{formatMoney(mp.projected_spend)}</span>
              </Link>
              <Link className="plan-row" href="/finance/goals">
                <span>Required for goals</span>
                <span data-money>{formatMoney(summary.goal_funding.total_monthly_needed)}</span>
              </Link>
            </Card>
            <Coverage plan={plan} forecast={f.error ? undefined : forecast} today={today} />
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Monthly budgets"
                description="Recorded spending · open a category to review purchases."
              />
              {summary.current_month.budget_vs_actual.map((row) => (
                <Link
                  key={row.category}
                  href={
                    '/finance/transactions?month=' +
                    summary.current_month.month +
                    '&category=' +
                    (row.category_id ?? '')
                  }
                  className="plan-row"
                >
                  <span>
                    {row.category}
                    {row.is_non_monthly && (
                      <span className="block text-label text-fg-tertiary">
                        Monthly equivalent · {row.billing_cycle}
                      </span>
                    )}
                  </span>
                  <span data-money>
                    {formatMoney(row.is_non_monthly ? (row.monthly_equivalent_spent ?? row.spent) : row.spent)} /{' '}
                    {formatMoney(row.monthly_budget ?? row.budget)}
                  </span>
                </Link>
              ))}
              <div className="mt-3 flex flex-wrap gap-4 text-sm text-primary">
                <Link href="/finance/budgets">Edit limits →</Link>
                <Link href="/finance/budget-builder">Rebalance →</Link>
              </div>
            </Card>
            <Card>
              <CardHeader title="Priorities & commitments" />
              <Link href="/finance/investments?tab=Real%20Estate" className="plan-row">
                <span>WEST at delivery</span>
                <strong data-money>{west ? west.funded_pct + '% funded' : 'Open projection →'}</strong>
              </Link>
              {links.map((item) => (
                <Link key={item.href} href={item.href} className="plan-row">
                  <span className="flex items-center gap-3">
                    <item.icon className="h-4 w-4 text-primary" />
                    {item.label}
                  </span>
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              ))}
            </Card>
          </div>
        </>
      )}
      {active === 'calendar' && forecast && (
        <>
          <Card>
            <CardHeader
              title="Next 30 days"
              description="Cumulative change from zero, including estimated daily spending. Includes manually planned payments."
            />
            <ForecastChart data={series} />
          </Card>
          <CalendarGrid series={series} entries={confirmedEntries} events={events} today={today} />
          <Card>
            <CardHeader
              title="Expected activity"
              action={
                <select
                  value={filter}
                  aria-label="Filter schedule"
                  className="min-h-11 rounded-xl bg-surface-2 px-3 text-sm"
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="all">All</option>
                  <option value="in">Income</option>
                  <option value="out">Payments</option>
                </select>
              }
            />
            <BillsTimeline events={shown} daysAhead={29} maxItems={shown.length} today={today} />
            <div className="mt-3 flex flex-wrap gap-4 text-sm text-primary">
              <Link href="/finance/income">Income</Link>
              <Link href="/finance/subscriptions">Bills</Link>
              <Link href="/finance/installments">MSI</Link>
              <Link href="/finance/debt">Debts</Link>
            </div>
            <Link className="plan-row text-primary" href="/finance/plan?view=accounts">
              Add an upcoming payment →
            </Link>
          </Card>
        </>
      )}
      {active === 'scenarios' && mp && !q.error && !f.error && summary && forecast && (
        <Scenarios
          plan={plan}
          base={{
            today,
            savings: mp.projected_savings,
            weekly: v?.week_left ?? null,
            through: v?.through_date ?? null,
            msi: summary.installments.total_monthly_commitment,
            west,
            events: forecast.events,
            series: forecast.series,
            entries: confirmedEntries,
          }}
        />
      )}
      {active === 'review' && !q.error && summary && <Review plan={plan} summary={summary} today={today} />}
    </Page>
  )
}
