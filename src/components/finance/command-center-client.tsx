'use client'

import { useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { Landmark, LockKeyhole, RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { Segmented } from '@/components/ui/segmented'
import { BillsTimeline, type ForecastEvent } from '@/components/finance/bills-timeline'
import { DailySpendingPlan } from '@/components/finance/daily-spending-plan'
import { BudgetWatch } from '@/components/finance/budget-watch'
import { WolffWidget, proactiveFromChat, type InsightsPayload } from '@/components/finance/wolff-widget'
import { HouseholdSpendingCard, MonthProjectionCard } from '@/components/finance/month-projection-card'
import { InstallPrompt } from '@/components/finance/install-prompt'
import { useFinanceData } from '@/hooks/use-finance-data'
import { cashOutlook, plannedPayments, plannedSeries } from '@/lib/household-plan'
import { Coverage } from './planner/coverage'
import { usePlan } from './planner/use-plan'
import { useRefreshReport } from './command-center/use-refresh-report'
import { fetchWestProjection } from '@/lib/west-projection-client'
import { MX_TIME_ZONE, mexicoCityToday, parseLocalDateKey } from '@/lib/dates'
import { formatCompact, formatDateShort, formatDelta, formatMoney, formatWeekdayShort } from '@/lib/format'
import { canonicalOwner, ownersEqual } from '@/lib/owners'
import { cn } from '@/lib/utils'
import type { Summary, Forecast } from './command-center/types'
import { DashboardWidgets } from './command-center/board-widgets'
import { KpiCard, SectionHeader } from './command-center/ui'
import { BabyProgressCard, EducationFundCard, WestProgressCard } from './command-center/plans'
import { resolveWestPlan } from './command-center/west-plan'
import { buildAttentionItems } from './command-center/attention'
import { NeedsAttention } from './command-center/needs-attention'
import { RecentActivity, type RecentRow } from './command-center/recent-activity'
import { useHomeScope, useViewer } from './command-center/use-viewer'

const ForecastChart = dynamic(() => import('@/components/finance/forecast-chart').then(m => m.ForecastChart), { loading: () => <div className="h-[220px] animate-pulse" aria-label="Loading forecast chart" /> })

const REQUEST_TIMEOUT_MS = 20_000

function readJson<T>(url: string) {
  return async (signal: AbortSignal): Promise<T> => {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.any ? AbortSignal.any([signal, timeout]) : signal })
    if (!response.ok) throw new Error(`Request failed (${response.status})`)
    return response.json() as Promise<T>
  }
}

interface NetWorthPayload {
  snapshots?: Array<{ snapshot_date: string; net_worth: number }>
  summary?: { latest: { net_worth: number; total_assets: number; total_liabilities: number; date: string } | null; delta?: number; count?: number }
}

const RECENT_ROWS = 5

function upcomingEvents(summary: Summary | undefined, forecast: Forecast | null | undefined): ForecastEvent[] | null {
  if (summary?.upcoming) {
    return summary.upcoming.map(item => ({
      date: item.date.slice(0, 10),
      name: item.label,
      type: item.kind === 'bill' ? 'subscription' : item.kind,
      amount_mxn: item.kind === 'income' ? Math.abs(item.amount) : -Math.abs(item.amount),
    }))
  }
  return forecast?.events ?? null
}

function greeting(now: Date): string {
  const hour = Number(now.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: MX_TIME_ZONE }))
  return hour < 12 ? 'Good morning' : hour < 19 ? 'Good afternoon' : 'Good evening'
}

export default function CommandCenterClient() {
  const [customizing, setCustomizing] = useState(false)
  const plan = usePlan()
  const { owner: viewer } = useViewer()
  const [scope, setScope] = useHomeScope()
  const scopeOwner = viewer && scope === 'you' ? viewer : null

  // Every request settles on its own: the hero renders as soon as summary
  // lands, WEST and the rest fill in after (perf-03). Mona's inputs ride in
  // the same first batch and are passed down as props (perf-02, MOB-07).
  const summaryQ = useFinanceData<Summary>('home:summary', readJson('/api/finance/summary'))
  const summary = summaryQ.data
  const needsWestFetch = !!summary && !summary.west_plan
  const westQ = useFinanceData<unknown>('home:west', () => fetchWestProjection(true), { enabled: needsWestFetch })
  const forecastQ = useFinanceData<Forecast>('home:forecast', readJson('/api/finance/forecast?days=30'))
  const netWorthQ = useFinanceData<NetWorthPayload>('home:net-worth', readJson('/api/finance/net-worth?days=40'))
  const insightsQ = useFinanceData<InsightsPayload>('home:insights', readJson('/api/finance/insights'), { minIntervalMs: 30 * 60_000 })
  const chatQ = useFinanceData<unknown>('home:proactive', readJson('/api/finance/wolff-chat?latest_proactive=1'), { minIntervalMs: 5 * 60_000 })
  useRefreshReport([summaryQ, westQ, forecastQ, netWorthQ, insightsQ, chatQ, plan.query])

  const refreshAll = () => {
    void plan.query.refresh()
    void summaryQ.refresh()
    void forecastQ.refresh()
    void netWorthQ.refresh()
    void insightsQ.refresh()
    void chatQ.refresh()
    if (needsWestFetch) void westQ.refresh()
  }

  const now = new Date()
  const today = mexicoCityToday(now)
  const month = summary?.current_month.month || today.slice(0, 7)

  const westPlan = summary?.west_plan
    ? resolveWestPlan(summary.west_plan, null, month)
    : westQ.loading || (westQ.data === undefined && !westQ.error) ? undefined : resolveWestPlan(null, westQ.data, month)

  // owner_spend / recent_transactions come with the summary (perf-13): no browser ledger read.
  const ownerSpend = summary?.owner_spend ?? null
  const allRecent: RecentRow[] | undefined = summary
    ? ((scopeOwner && summary.recent_by_owner?.[scopeOwner]) || summary.recent_transactions || []).map(r => ({ ...r, type: r.type === 'income' ? 'income' as const : r.type === 'expense' ? 'expense' as const : undefined }))
    : undefined
  const recentRows = allRecent && (scopeOwner ? allRecent.filter(r => ownersEqual(r.owner, scopeOwner)) : allRecent).slice(0, RECENT_ROWS)

  const attention = summary ? buildAttentionItems(summary, today) : []
  const upcoming = (forecastQ.error ? undefined : forecastQ.data?.events) ?? upcomingEvents(summary, undefined)
  const confirmedEntries = plan.query.error ? [] : plan.entries
  const outlook = !forecastQ.error && forecastQ.data && cashOutlook(confirmedEntries, forecastQ.data.series, today)
  if (outlook && outlook.low < 0) {
    const amount = formatMoney(-outlook.low)
    attention.unshift({
      id: 'cash-shortfall',
      tone: 'negative',
      title: `Cash could run ${amount} short on ${formatDateShort(outlook.date)}`,
      titleMoney: amount,
      detail: 'Based on scheduled payments and cash outside your reserve.',
      href: '/finance/plan?view=calendar',
      cta: 'Review',
    })
  }
  const attentionCategories = attention.flatMap(item => item.category ? [item.category] : [])
  const payments = plannedPayments(confirmedEntries)
  const openActions = confirmedEntries.filter(e => e.kind === 'review' && !e.done && e.date <= today)
  const events = upcoming || payments.length ? [...(upcoming ?? []), ...payments] : null
  const proactive = chatQ.data === undefined ? (chatQ.error ? null : undefined) : proactiveFromChat(chatQ.data)

  if (summaryQ.loading && !summary) {
    return (
      <div className="mx-auto w-full max-w-[1200px] space-y-5" aria-busy="true" aria-label="Loading your finances">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-surface-2" />
        <div className="h-56 animate-pulse rounded-2xl bg-surface-2" />
        <div className="grid gap-4 lg:grid-cols-2"><div className="h-36 animate-pulse rounded-xl bg-surface-2" /><div className="h-36 animate-pulse rounded-xl bg-surface-2" /></div>
      </div>
    )
  }

  if (!summary?.current_month) {
    return (
      <Card className="mx-auto max-w-xl">
        <h1 className="text-xl font-semibold text-fg">Your finances are unavailable</h1>
        <ErrorState compact className="mt-2" title="Could not load this month" body="Check your connection and try again." onRetry={() => void summaryQ.refresh()} retryLabel={summaryQ.refreshing ? 'Retrying…' : 'Try again'} />
      </Card>
    )
  }

  const cm = summary.current_month
  const dateLine = formatWeekdayShort(today)
  const daysLeft = cm.days_in_month - cm.day_of_month + 1
  const monthName = parseLocalDateKey(`${month}-01`).toLocaleDateString('en-US', { month: 'long' })
  const refreshing = summaryQ.refreshing
  const updatedAt = summaryQ.updatedAt ? new Date(summaryQ.updatedAt) : null
  const nw = netWorthQ.data?.summary?.latest ?? null
  const nwDelta = (netWorthQ.data?.summary?.count ?? 0) >= 2 ? netWorthQ.data?.summary?.delta ?? null : null
  const nwSince = netWorthQ.data?.snapshots?.[0]?.snapshot_date
  const ef = summary.emergency_fund
  const efStaleDays = ef.days_since_confirmed ?? null
  // One free-cash number (WS4): planned = budgets + clean-month run rate; free = income − planned.
  const planned = summary.cash_flow.planned_spend ?? summary.cash_flow.fixed_commitments
  const plannedPct = summary.cash_flow.monthly_income > 0 ? Math.round(planned / summary.cash_flow.monthly_income * 100) : null
  const baby = summary.baby_plan && summary.baby_plan.planning_total > 0 ? summary.baby_plan : null
  const education = baby && (baby.education?.monthly_contribution ?? 0) > 0 ? baby.education : null
  const scopedSpend = scopeOwner && ownerSpend ? { owner: scopeOwner, amount: Object.entries(ownerSpend).find(([k]) => canonicalOwner(k) === scopeOwner)?.[1] ?? 0 } : null

  return (
    <div className="mx-auto flex w-full max-w-[1200px] min-w-0 flex-col gap-5 sm:gap-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-label font-medium text-fg-tertiary">Today · {dateLine} · {daysLeft} day{daysLeft === 1 ? '' : 's'} left in {monthName}</p>
          <h1 className="mt-1 text-[1.75rem] font-semibold leading-[2.125rem] tracking-[-0.02em] text-fg">{greeting(now)}{viewer ? `, ${viewer}` : ''}</h1>
          <p role="status" className="mt-1 text-label text-fg-tertiary">{refreshing ? 'Refreshing your finances…' : updatedAt ? `Updated ${updatedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {viewer && (
            <Segmented ariaLabel="Whose view" size="sm" value={scope} onChange={setScope}
              options={[{ value: 'you', label: 'You' }, { value: 'together', label: 'Together' }]} />
          )}
          <button type="button" onClick={() => setCustomizing(true)} aria-haspopup="dialog"
            className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-medium text-primary hover:bg-surface-2">
            <SlidersHorizontal className="size-4" aria-hidden="true" />Customize
          </button>
          <button type="button" aria-label="Refresh" title="Refresh" onClick={refreshAll} disabled={refreshing}
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-border text-fg-secondary hover:bg-surface-2 hover:text-fg disabled:opacity-50">
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} aria-hidden="true" />
          </button>
        </div>
      </header>

      {summaryQ.error && <p role="alert" className="rounded-xl border border-warning/30 bg-warning-bg p-3 text-sm text-fg">Could not refresh your finances. Showing the last successful update{updatedAt ? ` from ${updatedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}.</p>}

      {openActions.length > 0 && <Link href="/finance/plan?view=review" className="plan-row rounded-xl border border-border bg-surface px-4">
        <strong>{openActions.length} shared action{openActions.length === 1 ? '' : 's'} due</strong><span className="text-primary">Review together →</span>
      </Link>}
      {attention.length > 0 && <NeedsAttention items={attention} />}

      <DashboardWidgets
        open={customizing}
        onClose={() => setCustomizing(false)}
        widgets={{
          apartment: <MonthProjectionCard projection={summary.month_projection} westPlan={westPlan} monthLabel={monthName} />,
          spending: <HouseholdSpendingCard monthLabel={monthName} spent={cm.total_spent} variable={summary.variable} ownerSpend={ownerSpend} highlightOwner={scopeOwner} />,
          mona: <WolffWidget insights={insightsQ.error ? null : insightsQ.data} proactive={proactive} summary={summary} loading={insightsQ.loading} overBudgetShown={attentionCategories.length > 0} />,
          activity: <RecentActivity rows={recentRows} scopeOwner={scopeOwner} />,
          west: westPlan === null ? null : <WestProgressCard plan={westPlan} />,
          baby: baby && <BabyProgressCard plan={baby} />,
          budgets: <BudgetWatch summary={summary} exclude={attentionCategories} />,
          schedule: (
            <Card>
              <SectionHeader title="Next 14 days" subtitle="Bills, income and plan events" action={{ label: 'Manage', href: '/finance/plan?view=calendar' }} />
              {events ? <BillsTimeline events={events} moreHref="/finance/plan?view=calendar" daysAhead={14} maxItems={6} today={today} /> : forecastQ.error ? <p className="py-4 text-sm text-fg-tertiary">Upcoming bills unavailable. Refresh to retry.</p> : <div className="h-24 animate-pulse rounded-lg bg-surface-2" aria-label="Loading upcoming bills" />}
            </Card>
          ),
          weekly: <DailySpendingPlan summary={summary} westTarget={westPlan?.month_target ?? null} ownerSpent={scopedSpend} />,
          coverage: <Coverage plan={plan} today={today} forecast={forecastQ.error ? undefined : forecastQ.data} />,
          tagging: summary.baby_plan?.untagged_candidates ? (
            <Link href="/finance/family#baby-review" className="flex min-h-11 items-center rounded-xl border border-border bg-surface p-4 text-sm font-medium text-primary">
              Review possible baby expenses ({summary.baby_plan.untagged_candidates}) →
            </Link>
          ) : null,
          netWorth: nw ? (
            <KpiCard icon={Landmark} label="Net worth" href="/finance/investments" value={formatCompact(nw.net_worth)}
              sublabel={<>
                <span data-money>Assets {formatCompact(nw.total_assets)} · Debts {formatCompact(nw.total_liabilities)}</span>
                {nwDelta != null && nwDelta !== 0 && <span className={cn('mt-0.5 block', nwDelta > 0 ? 'text-positive' : 'text-negative')} data-money>{formatDelta(nwDelta)} since {nwSince ? formatDateShort(parseLocalDateKey(nwSince)) : 'last month'}</span>}
              </>} />
          ) : (
            <KpiCard icon={Landmark} label="Net worth" href="/finance/investments" value="—" money={false} sublabel={netWorthQ.loading ? 'Loading…' : netWorthQ.error ? 'Snapshot unavailable' : 'No snapshot yet'} />
          ),
          emergency: (
            <KpiCard icon={ShieldCheck} label="Emergency runway" href="/finance/emergency-fund" money={false}
              value={`${ef.months_covered.toFixed(1)} mo`}
              sublabel={<span><span data-money>{formatCompact(ef.current)}</span> reserve · {ef.essentials_basis === 'manual' ? 'manual essentials' : 'of essentials'}{efStaleDays != null && efStaleDays > 45 ? <span className="mt-0.5 block text-warning">Balance confirmed {efStaleDays} days ago</span> : null}</span>} />
          ),
          planned: (
            <KpiCard icon={LockKeyhole} label="Planned spend" href="/finance/budget-builder" money={false}
              value={plannedPct != null ? `${plannedPct}%` : '—'}
              sublabel={<span>of income · <span data-money>{formatCompact(planned)}</span> planned · <span data-money>{formatCompact(summary.cash_flow.discretionary_available)}</span> typical monthly surplus</span>} />
          ),
          forecast: (
            <Card>
              <SectionHeader title="Cumulative change" subtitle="Next 30 days from zero, including estimated everyday spending" />
              {forecastQ.data && !forecastQ.error ? <ForecastChart data={plannedSeries(confirmedEntries, forecastQ.data.series)} height={220} /> : <p className="py-8 text-center text-sm text-fg-tertiary">{forecastQ.error ? 'Forecast unavailable' : 'Loading forecast…'}</p>}
            </Card>
          ),
          education: education && <EducationFundCard education={education} />,
        }}
      />

      <InstallPrompt />
    </div>
  )
}
