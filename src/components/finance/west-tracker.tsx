'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { GlassCard } from '@/components/ui/glass-card'
import { Check } from 'lucide-react'
import Link from 'next/link'
import * as charts from '@/components/ui/chart-primitives'
import { CHART_TOOLTIP_STYLE } from '@/lib/chart-style'
import { CHART } from '@/lib/chart-theme'
import { OWNERS } from '@/lib/owners'
import { fetchWestProjection } from '@/lib/west-projection-client'
import { projectWest, type WestSchedule } from '@/lib/west-projection'
import { mexicoCityToday, parseLocalDateKey } from '@/lib/dates'
import { nextWestMilestone } from '@/lib/west-milestones'
import { formatCompact, formatDateShort, formatMonthShort } from '@/lib/format'

const {
  ResponsiveContainer, AreaChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} = charts

function cn(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' ') }
function fmt(n: number, d = 0) { return new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n) }
function fmtMXN(n: number) { return `$${fmt(n)} MXN` }
function fmtShort(n: number) { return `$${(n / 1e6).toFixed(1)}M` }
/** 'Oct 2026', or "Oct '26" (the app-wide short form — "Oct 26" reads as a day). */
function monthLabel(key: string, year: '2-digit' | 'numeric' = 'numeric') {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(y, m - 1, 1)
  if (year === '2-digit') return `${d.toLocaleDateString('en-US', { month: 'short' })} '${String(y).slice(2)}`
  return d.toLocaleDateString('en-US', { month: 'short', year })
}

// Projection chart tooltip: the axis' month format, the series in legend
// order, and the stacked total (which includes Laura's Infonavit).
const WEST_SERIES: Array<{ key: 'paid' | 'investments' | 'crypto' | 'infonavit'; label: string; color: string }> = [
  { key: 'paid', label: 'Direct Payments', color: 'hsl(var(--chart-1))' },
  { key: 'investments', label: 'Investments (GBM)', color: 'hsl(var(--chart-3))' },
  { key: 'crypto', label: 'Crypto', color: 'hsl(var(--chart-5))' },
  { key: 'infonavit', label: `${OWNERS[1]}'s Infonavit`, color: 'hsl(var(--owner-b))' },
]

interface WestTooltipProps {
  active?: boolean
  label?: string | number
  payload?: Array<{ payload?: Record<string, number | string> }>
}

function WestChartTooltip({ active, label, payload }: WestTooltipProps) {
  const row = payload?.[0]?.payload
  if (!active || !row) return null
  return (
    <div style={CHART_TOOLTIP_STYLE} className="min-w-[13rem] text-xs">
      <p className="mb-1 font-semibold">{formatMonthShort(String(label ?? row.month), { withYear: true })}</p>
      <ul className="space-y-0.5">
        {WEST_SERIES.map(s => (
          <li key={s.key} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}</span>
            <span className="tabular-nums" data-money>{fmtMXN(Number(row[s.key]) || 0)}</span>
          </li>
        ))}
        <li className="mt-1 flex justify-between gap-3 border-t border-[hsl(var(--border))] pt-1 font-semibold">
          <span>Total</span><span className="tabular-nums" data-money>{fmtMXN(Number(row.total) || 0)}</span>
        </li>
        <li className="flex justify-between gap-3 text-[hsl(var(--text-secondary))]">
          <span>Property value</span><span className="tabular-nums" data-money>{fmtMXN(Number(row.property_value) || 0)}</span>
        </li>
      </ul>
    </div>
  )
}

interface WestData {
  target: number
  delivery_date: string
  months_to_delivery: number
  /** Raw schedule the server projected from; the sliders re-run the same engine on it. */
  schedule?: WestSchedule
  as_of?: string
  current_status: {
    amount_paid: number
    pct_paid: number
    investment_value: number
    crypto_value: number
    infonavit_laura: number
    total_available: number
    gap: number
    funded_pct?: number
    crypto_value_known?: boolean
  }
  projected_at_delivery: {
    total_paid: number
    investment_value: number
    crypto_value: number
    infonavit_laura: number
    total_projected: number
    gap: number
    gap_pct: number
    financing_needed: number
    sub_million_gap: boolean
  } | null
  monthly_projection: Array<{
    month: string; paid: number; investments: number; crypto: number; infonavit: number; total: number; gap: number; property_value: number
  }>
  milestones: Array<{ date: string; label: string; status: string }>
  property: {
    purchase_price: number; current_market_value: number; appreciation_rate: number
    projected_value_at_delivery: number; equity_at_delivery: number
  }
  assumptions: {
    investment_return: number; appreciation_rate: number; debt_payoff_total: number; crypto_growth?: number
    investment_return_basis?: 'override' | 'gbm-net' | 'default'
    gbm_gross_rate?: number | null
    gbm_commission_rate?: number | null
  }
  behavioral?: {
    monthly_net_savings_history: Array<{ month: string; income: number; expenses: number; net: number }>
    avg_monthly_net_savings: number
    recent_3mo_net_savings: number
    assumed_monthly_contribution: number
    projected_total_at_delivery: number
    projected_gap_at_delivery: number
    fully_funded_month: string | null
    required_monthly_contribution: number
    cumulative_vs_capacity_since_jan?: number
    ytd_months?: number
  }
  savings_plan?: {
    gap_to_close: number
    purchase_gap?: number
    furnishing_budget?: number
    flat_monthly_equivalent?: number
    months: Array<{ month: string; capacity: number; target: number; notes: string[] }>
    total_nominal: number
    stretch_factor: number
    feasible?: boolean
    projected_shortfall_at_delivery?: number
    options?: Array<{ kind: string; amount: number; label: string }>
    assumptions?: { base_capacity: number; capacity_basis?: string }
  }
}

// ─── Month-by-month savings plan to full payment at delivery ───
// Judged against CAPACITY (what the household really nets), not the stretch
// target: a plan asking 129% of capacity every month can never read "on
// track", so the stretch is shown as the two gaps it would close instead.
function WestSavingsPlanCard({ data }: { data: WestData }) {
  const plan = data.savings_plan
  if (!plan || plan.months.length === 0 || plan.gap_to_close <= 0) return null

  const maxBar = Math.max(...plan.months.map(m => Math.max(m.target, m.capacity)), 1)
  const feasible = plan.feasible ?? plan.stretch_factor <= 1.05
  const capacity = plan.assumptions?.base_capacity
  const cumulative = data.behavioral?.cumulative_vs_capacity_since_jan
  const shortfall = plan.projected_shortfall_at_delivery ?? 0

  return (
    <GlassCard>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between mb-4">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">Savings plan — fully paid + furnished at delivery</h3>
          <p className="text-xs text-[hsl(var(--text-secondary))] mt-0.5">
            {capacity != null ? <>Capacity {fmtMXN(capacity)}/mo (median of the last 3 months) · </> : null}
            stretch targets close {fmtMXN(plan.gap_to_close)} by delivery
          </p>
        </div>
        <span className={cn(
          'w-fit shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold',
          feasible ? 'bg-emerald-500/15 text-positive' : 'bg-amber-500/15 text-warning'
        )}>
          {feasible
            ? `${Math.round(plan.stretch_factor * 100)}% of capacity — achievable`
            : `Stretch asks ${Math.round(plan.stretch_factor * 100)}% of capacity`}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="rounded-lg border border-[hsl(var(--border))] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Purchase gap</p>
          <p className="num-metric text-lg font-bold tabular-nums">{formatCompact(plan.purchase_gap ?? plan.gap_to_close)}</p>
          <p className="text-[11px] text-[hsl(var(--text-tertiary))]">financing if nothing extra is saved</p>
        </div>
        <div className="rounded-lg border border-[hsl(var(--border))] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Furnishing</p>
          <p className="num-metric text-lg font-bold tabular-nums">{formatCompact(plan.furnishing_budget ?? 0)}</p>
          <p className="text-[11px] text-[hsl(var(--text-tertiary))]">budget on top of the purchase</p>
        </div>
      </div>

      {!feasible && shortfall > 0 && (
        <div className="mb-4 rounded-lg bg-amber-500/10 px-3 py-2.5 text-xs text-[hsl(var(--text-secondary))]">
          <p className="font-semibold text-warning">Saving at capacity, delivery arrives {formatCompact(shortfall)} short of purchase + furnishing.</p>
          {plan.options && plan.options.length > 0 && (
            <p className="mt-1">Options: {plan.options.map(o => o.label).join(' · ')}</p>
          )}
        </div>
      )}

      {typeof cumulative === 'number' && (data.behavioral?.ytd_months ?? 0) > 0 && (
        <p className="mb-3 text-xs text-[hsl(var(--text-secondary))]">
          Since January: <span className={cn('font-semibold tabular-nums', cumulative >= 0 ? 'text-positive' : 'text-warning')}>
            {fmtMXN(Math.abs(cumulative))} {cumulative >= 0 ? 'ahead of' : 'behind'}
          </span> capacity over {data.behavioral?.ytd_months} months
        </p>
      )}

      <div className="flex items-center gap-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">
        <span className="w-14 shrink-0">Month</span>
        <span className="flex-1" />
        <span className="w-14 sm:w-20 shrink-0 text-right">Capacity</span>
        <span className="w-14 sm:w-20 shrink-0 text-right">Stretch</span>
      </div>
      <div className="space-y-2">
        {plan.months.map(m => (
          <div key={m.month}>
            <div className="flex items-center gap-3">
              <span className="w-14 shrink-0 text-xs font-medium text-[hsl(var(--text-secondary))]">{monthLabel(m.month, '2-digit')}</span>
              <div className="relative flex-1 h-4 rounded bg-[hsl(var(--bg-elevated))] overflow-hidden" title={`Capacity ${fmtMXN(m.capacity)} · stretch ${fmtMXN(m.target)}`}>
                <div className="absolute inset-y-0 left-0 rounded bg-violet-500/25" style={{ width: `${Math.max(2, Math.round((m.target / maxBar) * 100))}%` }} />
                <div className="absolute inset-y-0 left-0 rounded bg-gradient-to-r from-violet-500/80 to-purple-500/80" style={{ width: `${Math.max(2, Math.round((m.capacity / maxBar) * 100))}%` }} />
              </div>
              <span className="w-14 sm:w-20 shrink-0 text-right num-metric text-xs font-bold tabular-nums">
                <span className="sm:hidden">{formatCompact(m.capacity)}</span>
                <span className="hidden sm:inline">${m.capacity.toLocaleString()}</span>
              </span>
              <span className="w-14 sm:w-20 shrink-0 text-right text-xs tabular-nums text-[hsl(var(--text-tertiary))]">
                <span className="sm:hidden">{formatCompact(m.target)}</span>
                <span className="hidden sm:inline">${m.target.toLocaleString()}</span>
              </span>
            </div>
            {m.notes.length > 0 && (
              <p className="mt-0.5 pl-[68px] text-[11px] leading-snug text-[hsl(var(--text-tertiary))]">{m.notes.join(' · ')}</p>
            )}
          </div>
        ))}
      </div>

      <p className="mt-3 pt-2 border-t border-[hsl(var(--border))] text-[11px] text-[hsl(var(--text-tertiary))]">
        Solid bar = capacity, faint bar = stretch target. Stretch totals {fmtMXN(plan.total_nominal)} over {plan.months.length} monthly contributions (this month through delivery) and grows to {fmtMXN(plan.gap_to_close)} at the base GBM return. Recomputed from live balances on every load.
      </p>
    </GlassCard>
  )
}

// ─── Readiness: plan vs actual savings behavior + Mona's WEST verdict ───
function WestReadinessCard({ data }: { data: WestData }) {
  const [westInsights, setWestInsights] = useState<Array<{ icon: string; title: string; detail: string; type: string }>>([])

  useEffect(() => {
    fetch('/api/finance/insights', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const all = d?.insights || []
        setWestInsights(all.filter((i: { category?: string }) => (i.category || '').toUpperCase() === 'WEST'))
      })
      .catch(() => {})
  }, [])

  const b = data.behavioral
  if (!b) return null
  const planGap = data.projected_at_delivery?.gap ?? 0
  const plan = data.savings_plan
  const furnishing = plan?.furnishing_budget ?? 0
  // Purchase + furnishing at capacity — the same verdict as the savings-plan card.
  const shortfall = plan?.projected_shortfall_at_delivery ?? Math.max(0, b.projected_gap_at_delivery + furnishing)
  const behaviorCloses = shortfall <= 0
  const needed = plan?.flat_monthly_equivalent ?? b.required_monthly_contribution

  return (
    <GlassCard>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-semibold">Readiness — plan vs actual behavior</h3>
          <p className="text-xs text-[hsl(var(--text-secondary))] mt-0.5">
            What happens if your real capacity ({fmtMXN(b.recent_3mo_net_savings)}/mo, median of the last 3 months) flows into GBM{furnishing > 0 ? <> — purchase + {formatCompact(furnishing)} furnishing</> : null}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Scheduled plan gap</p>
          <p className={cn('num-metric text-xl font-bold', planGap > 0 ? 'text-warning' : 'text-positive')}>
            {planGap > 0 ? fmtShort(planGap) : 'Funded'}
          </p>
          <p className="text-[10px] text-[hsl(var(--text-tertiary))]">at delivery, no extra saving</p>
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">At current behavior</p>
          <p className={cn('num-metric text-xl font-bold', behaviorCloses ? 'text-positive' : 'text-warning')}>
            {behaviorCloses ? 'Funded' : `${formatCompact(shortfall)} short`}
          </p>
          <p className="text-[10px] text-[hsl(var(--text-tertiary))]">
            {furnishing > 0 ? 'purchase + furnishing at delivery' : 'at delivery'}
            {b.fully_funded_month ? ` · purchase alone funded by ${monthLabel(b.fully_funded_month)}` : ''}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Real savings run-rate</p>
          <p className="num-metric text-xl font-bold">{fmtMXN(b.recent_3mo_net_savings)}</p>
          <p className="text-[10px] text-[hsl(var(--text-tertiary))]">/mo, median of the last 3 months</p>
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Needed to close gap</p>
          <p className="num-metric text-xl font-bold text-info">{fmtMXN(needed)}</p>
          <p className="text-[10px] text-[hsl(var(--text-tertiary))]">flat /mo into GBM until delivery{plan?.flat_monthly_equivalent != null && furnishing > 0 ? ', incl. furnishing' : ''}; the plan below varies by month</p>
        </div>
      </div>

      {westInsights.length > 0 && (
        <div className="mt-4 pt-3 border-t border-[hsl(var(--border))] space-y-2.5">
          {westInsights.map((ins, i) => (
            <div key={i} className="flex items-start gap-2.5">
              <span className="text-xs mt-0.5">🐺</span>
              <div className="min-w-0">
                <p className="text-xs font-medium">{ins.icon} {ins.title}</p>
                <p className="text-[11px] text-[hsl(var(--text-secondary))] leading-relaxed mt-0.5">{ins.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  )
}

// ─── Legend Item ───
function LegendItem({ color, label, value, striped, border }: {
  color: string; label: string; value?: string; striped?: boolean; border?: boolean
}) {
  return (
    <div className="flex items-center gap-1.5">
      <div className={cn("h-2.5 w-2.5 rounded-sm shrink-0", color, border && "border border-[hsl(var(--border))]")}
        style={striped ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent, transparent 2px, rgba(0,0,0,0.15) 2px, rgba(0,0,0,0.15) 4px)' } : undefined} />
      <span className="text-xs text-[hsl(var(--text-secondary))]">{label}</span>
      {value && <span className="text-xs font-semibold tabular-nums">{value}</span>}
    </div>
  )
}

// ─── Status Pill ───
function StatusPill({ status }: { status: string }) {
  const config: Record<string, { label: string; cls: string }> = {
    on_track: { label: 'On track', cls: 'bg-emerald-500/10 text-positive' },
    growing: { label: 'Growing', cls: 'bg-blue-500/10 text-info' },
    static: { label: 'Static', cls: 'bg-amber-500/10 text-warning' },
    not_set: { label: 'Not set', cls: 'bg-[hsl(var(--accent))] text-[hsl(var(--text-secondary))]' },
    gap: { label: 'Needs plan', cls: 'bg-red-500/10 text-red-600' },
    covered: { label: 'Covered by plan', cls: 'bg-emerald-500/10 text-positive' },
    financing: { label: 'Needs financing', cls: 'bg-amber-500/10 text-warning' },
  }
  const c = config[status] || config.not_set
  return <span className={cn("text-[10px] font-medium px-2 py-0.5 rounded-full", c.cls)}>{c.label}</span>
}

// ─── Rate presets + caption, shared by the Real Estate and Portfolio variants ───
function rateScenarios(data: WestData) {
  const serverRate = data.assumptions.investment_return * 100
  const presets = [
    { label: 'Conservative', rate: 8.0 },
    { label: data.assumptions.investment_return_basis === 'gbm-net' ? 'GBM net' : 'Base', rate: Math.round(serverRate * 10) / 10 },
    { label: 'Optimistic', rate: 11.0 },
  ]
  const gross = data.assumptions.gbm_gross_rate
  const commission = data.assumptions.gbm_commission_rate
  const caption = data.assumptions.investment_return_basis === 'gbm-net' && gross != null && commission != null
    ? `GBM today: ${(gross * 100).toFixed(2)}% gross − ${(commission * 100).toFixed(2)}% commission = ${serverRate.toFixed(2)}% net`
    : `Base case ${serverRate.toFixed(1)}% net of commission`
  return { serverRate, presets, caption }
}

// ─── Client-side projection recalculation ───
// Same engine and schedule as the server, so slider moves and the API
// headline can't disagree.
function recalcProjection(data: WestData, rate: number, appreciationPct: number, cryptoGrowthPct: number) {
  // Sliders at the server's assumptions → show the server's numbers verbatim,
  // so this tab matches Home / Daily Brief / Reports to the peso (a separate
  // live crypto fetch would otherwise drift by a few hundred pesos).
  const a = data.assumptions
  const atServer = Math.abs(rate / 100 - a.investment_return) < 1e-6
    && Math.abs(appreciationPct / 100 - a.appreciation_rate) < 1e-6
    && Math.abs(cryptoGrowthPct / 100 - (a.crypto_growth ?? 0.15)) < 1e-6
  if (!data.schedule || (atServer && data.projected_at_delivery && data.monthly_projection.length > 0)) {
    const last = data.monthly_projection[data.monthly_projection.length - 1]
    const value = last?.property_value || data.target
    return { months: data.monthly_projection, projectedTotal: last?.total || 0, gap: last?.gap || 0, projectedPropertyValue: value, equityAtDelivery: value - data.target }
  }
  const run = projectWest(
    data.schedule,
    { paid: data.current_status.amount_paid, investments: data.current_status.investment_value, crypto: data.current_status.crypto_value },
    { annual_return: rate / 100, appreciation: appreciationPct / 100, crypto_growth: cryptoGrowthPct / 100 },
    data.as_of || mexicoCityToday(),
  )
  return {
    months: run.months,
    projectedTotal: run.total,
    gap: run.gap,
    projectedPropertyValue: run.property_value,
    equityAtDelivery: run.property_value - data.target,
  }
}

function saleMonthIn(data: WestData, months: Array<{ month: string }>): string | null {
  const m = data.schedule?.sale_remaining_date?.slice(0, 7)
  return m && months.some(x => x.month === m) ? m : null
}

// ═══════════════════════════════════════════
// FULL WEST TRACKER (Portfolio tab)
// ═══════════════════════════════════════════
export interface PrivateEquityExit { netMXN: number; targetPriceUsd: number; name: string }

export function WestTracker({ privateEquityExit = null }: { privateEquityExit?: PrivateEquityExit | null } = {}) {
  const [data, setData] = useState<WestData | null>(null)
  const [loading, setLoading] = useState(true)
  const [returnRate, setReturnRate] = useState(9.5) // net of GBM commission; replaced by the server's rate
  const [appreciationRate, setAppreciationRate] = useState(12.5)
  const [cryptoGrowth, setCryptoGrowth] = useState(15)

  useEffect(() => {
    fetchWestProjection<WestData>()
      .then(d => {
        setData(d)
        if (d?.assumptions?.investment_return) setReturnRate(d.assumptions.investment_return * 100)
        if (d?.assumptions?.appreciation_rate) setAppreciationRate(d.assumptions.appreciation_rate * 100)
        if (d?.assumptions?.crypto_growth) setCryptoGrowth(d.assumptions.crypto_growth * 100)
      })
      .catch(() => null)
      .finally(() => setLoading(false))
  }, [])

  // Client-side recalc when sliders move
  const projection = useMemo(() => {
    if (!data) return null
    return recalcProjection(data, returnRate, appreciationRate, cryptoGrowth)
  }, [data, returnRate, appreciationRate, cryptoGrowth])

  if (loading) {
    return <div className="h-64 rounded-xl bg-[hsl(var(--accent))] animate-pulse" />
  }
  if (!data || !projection) return null

  const target = data.target
  const amountPaid = data.current_status.amount_paid
  const investmentValue = data.current_status.investment_value
  const cryptoValue = data.current_status.crypto_value
  const projectedTotal = projection.projectedTotal
  const gap = Math.max(0, projection.gap)
  const plan = data.savings_plan
  // The verdict comes from the savings plan (purchase + furnishing at real
  // capacity), never from "gap < $1M" alone.
  const planKnown = !!plan && plan.gap_to_close > 0
  const planFeasible = planKnown && (plan.feasible ?? plan.stretch_factor <= 1.05)
  const planShortfall = plan?.projected_shortfall_at_delivery ?? 0
  const gapTone = !planKnown ? 'text-red-600' : planFeasible ? 'text-positive' : 'text-warning'
  const gapStatus = !planKnown ? 'gap' : planFeasible ? 'covered' : 'financing'
  const { presets: ratePresets, caption: rateCaption } = rateScenarios(data)
  const infonavit = data.current_status.infonavit_laura || 350000
  const projectedGrowth = Math.max(0, projectedTotal - amountPaid - investmentValue - cryptoValue - infonavit)

  // Every funding source gets a segment (same colours as Funding Sources), so
  // the segments plus the gap make up the target.
  const pctOf = (v: number) => Math.max(0, (v / target) * 100)
  const segments = (() => {
    let room = 100
    return [
      { key: 'paid', label: 'Paid', value: amountPaid, color: 'bg-emerald-500' },
      { key: 'investments', label: 'GBM', value: investmentValue, color: 'bg-blue-500' },
      { key: 'crypto', label: 'Crypto', value: cryptoValue, color: 'bg-amber-500' },
      { key: 'infonavit', label: 'Infonavit', value: infonavit, color: 'bg-pink-500' },
      { key: 'growth', label: 'Projected growth', value: projectedGrowth, color: 'bg-violet-500/60', striped: true },
    ].map(seg => {
      const width = Math.min(pctOf(seg.value), room)
      room -= width
      return { ...seg, width }
    })
  })()
  const fundedPct = (projectedTotal / target) * 100
  const gapPct = gap > 0 ? (gap / target) * 100 : 0

  // Calendar countdown: whole months, then the days left after them.
  // Local calendar dates: new Date('2027-12-31') is UTC midnight, a day early in Mexico City.
  const deliveryDate = parseLocalDateKey(data.delivery_date)
  const now = parseLocalDateKey(mexicoCityToday())
  const countdown = (() => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(deliveryDate.getFullYear(), deliveryDate.getMonth(), deliveryDate.getDate())
    if (end <= start) return { months: 0, days: 0 }
    let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth()
    const anchor = (m: number) => new Date(start.getFullYear(), start.getMonth() + m, Math.min(start.getDate(), new Date(start.getFullYear(), start.getMonth() + m + 1, 0).getDate()))
    if (anchor(months) > end) months -= 1
    return { months, days: Math.round((end.getTime() - anchor(months).getTime()) / 86_400_000) }
  })()
  const monthsRemaining = countdown.months
  const daysRemaining = countdown.days

  // Funding sources
  const lastProj = projection.months[projection.months.length - 1]
  const infonavitValue = data.current_status.infonavit_laura || 350000
  const fundingSources = [
    { name: 'Direct Payments', current: amountPaid, atDelivery: lastProj?.paid || 0, dotColor: 'bg-emerald-500', status: 'on_track', owner: OWNERS[0] },
    { name: 'GBM Investment', current: investmentValue, atDelivery: lastProj?.investments || 0, dotColor: 'bg-blue-500', status: 'growing', owner: 'shared' },
    { name: 'Crypto', current: cryptoValue, atDelivery: lastProj?.crypto || 0, dotColor: 'bg-amber-500', status: cryptoValue > 0 ? 'growing' : 'not_set', owner: 'shared' },
    { name: `${OWNERS[1]}'s Infonavit`, current: infonavitValue, atDelivery: infonavitValue, dotColor: 'bg-pink-500', status: 'on_track', owner: OWNERS[1] },
  ]

  return (
    <div className="space-y-4">
      {/* ── HERO ── */}
      <GlassCard className="p-5 sm:p-8 relative overflow-hidden">
        <div className={cn("absolute -top-24 -right-24 w-48 h-48 rounded-full blur-3xl", gapPct < 20 ? "bg-emerald-500/5" : "bg-amber-500/5")} />
        <div className="relative">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-xl">🏗️</div>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight">WEST Apartment</h2>
                <Link href="/finance/apartment" className="text-sm font-semibold text-primary">October 2027 payoff →</Link>
                <p className="text-sm text-[hsl(var(--text-secondary))]">
                  Target: <span className="font-semibold text-[hsl(var(--foreground))]">{fmtMXN(target)}</span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4 sm:gap-6">
              <div className="text-center">
                <p className="num-metric text-2xl sm:text-3xl font-bold tabular-nums">{monthsRemaining}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">{monthsRemaining === 1 ? 'Month' : 'Months'}</p>
              </div>
              <div className="h-8 w-px bg-[hsl(var(--border))]" />
              <div className="text-center">
                <p className="num-metric text-2xl sm:text-3xl font-bold tabular-nums">{daysRemaining}</p>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">{daysRemaining === 1 ? 'Day' : 'Days'}</p>
              </div>
              <div className="h-8 w-px bg-[hsl(var(--border))]" />
              <div className="text-center">
                <p className={cn('num-metric text-2xl sm:text-3xl font-bold tabular-nums', planKnown && !planFeasible ? 'text-warning' : fundedPct >= 100 ? 'text-positive' : 'text-fg')}>{fundedPct.toFixed(1)}%</p>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">At delivery</p>
              </div>
            </div>
          </div>

          {/* Progress bar */}
          <div className="space-y-2">
            <div className="flex h-4 sm:h-5 w-full rounded-full overflow-hidden bg-[hsl(var(--bg-elevated))]" role="img"
              aria-label={`Projected at delivery ${fundedPct.toFixed(1)}% of target; gap ${fmtMXN(gap)}`}>
              {segments.map(seg => (
                <div key={seg.key} className={cn('h-full transition-all duration-700', seg.color)} title={`${seg.label}: ${fmtMXN(seg.value)}`}
                  style={{ width: `${seg.width}%`, ...(seg.striped ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent, transparent 3px, rgba(0,0,0,0.1) 3px, rgba(0,0,0,0.1) 6px)' } : {}) }} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {segments.filter(seg => seg.value > 0).map(seg => (
                <LegendItem key={seg.key} color={seg.color} label={seg.label} value={fmtMXN(seg.value)} striped={seg.striped} />
              ))}
              <LegendItem color="bg-[hsl(var(--bg-elevated))]" label="Gap" value={fmtMXN(gap)} border />
            </div>
          </div>
        </div>
      </GlassCard>

      {/* ── VERDICT: purchase + furnishing at real capacity ── */}
      {planKnown && plan && (
        <div className={cn(
          'rounded-xl border px-4 py-3',
          planFeasible ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-amber-500/10 border-amber-500/30'
        )}>
          <p className={cn('text-sm font-bold', planFeasible ? 'text-positive' : 'text-warning')}>
            {planFeasible
              ? 'On course: purchase + furnishing funded at your real savings pace'
              : `Saving at your real pace, delivery arrives ${formatCompact(planShortfall)} short`}
          </p>
          <p className="text-xs text-[hsl(var(--text-secondary))] mt-0.5">
            Purchase gap {formatCompact(plan.purchase_gap ?? gap)} + furnishing {formatCompact(plan.furnishing_budget ?? 0)}
            {plan.assumptions?.base_capacity != null ? <>, against capacity of {formatCompact(plan.assumptions.base_capacity)}/mo</> : null}.
            {!planFeasible && plan.options && plan.options.length > 0 ? <> Options: {plan.options.map(o => o.label).join(' · ')}.</> : null}
          </p>
        </div>
      )}

      {/* ── FUNDING SOURCES ── */}
      <GlassCard className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Funding Sources</h3>

        {/* Desktop */}
        <div className="hidden sm:block">
          <div className="grid grid-cols-12 gap-3 text-xs font-medium text-[hsl(var(--text-secondary))] uppercase tracking-wider pb-2 border-b border-[hsl(var(--border))]">
            <div className="col-span-4">Source</div>
            <div className="col-span-2 text-right">Current</div>
            <div className="col-span-3 text-right">At Delivery</div>
            <div className="col-span-1 text-center">Owner</div>
            <div className="col-span-2 text-center">Status</div>
          </div>
          {fundingSources.map(src => (
            <div key={src.name} className="grid grid-cols-12 gap-3 py-3 items-center text-sm border-b border-[hsl(var(--border))] last:border-0">
              <div className="col-span-4 flex items-center gap-2">
                <div className={cn("h-2 w-2 rounded-full shrink-0", src.dotColor)} />
                <span className="font-medium">{src.name}</span>
              </div>
              <div className="col-span-2 text-right tabular-nums">{fmtMXN(src.current)}</div>
              <div className="col-span-3 text-right tabular-nums font-semibold">{fmtMXN(src.atDelivery)}</div>
              <div className="col-span-1 text-center">
                {src.owner === 'shared' ? (
                  <span className="flex items-center justify-center gap-0.5">
                    <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" title={OWNERS[0]} />
                    <span className="h-2 w-2 rounded-full bg-pink-500 shrink-0" title={OWNERS[1]} />
                  </span>
                ) : (
                  <span className={cn("text-[10px] font-medium capitalize", src.owner === 'laura' ? 'text-pink-600' : 'text-info')}>{src.owner}</span>
                )}
              </div>
              <div className="col-span-2 text-center"><StatusPill status={src.status} /></div>
            </div>
          ))}
          <div className="grid grid-cols-12 gap-3 py-3 items-center text-sm font-bold bg-[hsl(var(--bg-elevated))]/50 rounded-lg px-2 mt-1">
            <div className="col-span-4">Total Projected</div>
            <div className="col-span-2 text-right tabular-nums">{fmtMXN(amountPaid + investmentValue + cryptoValue + infonavitValue)}</div>
            <div className="col-span-3 text-right tabular-nums text-positive">{fmtMXN(projectedTotal)}</div>
            <div className="col-span-3" />
          </div>
          {gap > 0 && (
            <div className="grid grid-cols-12 gap-3 py-3 items-center text-sm font-bold px-2">
              <div className={cn("col-span-4", gapTone)}>
                Purchase gap <span className="font-normal text-xs text-[hsl(var(--text-tertiary))]">if nothing extra is saved</span>
              </div>
              <div className="col-span-2" />
              <div className={cn("col-span-3 text-right tabular-nums", gapTone)}>{fmtMXN(gap)}</div>
              <div className="col-span-3 text-center"><StatusPill status={gapStatus} /></div>
            </div>
          )}
        </div>

        {/* Mobile */}
        <div className="sm:hidden space-y-2">
          {fundingSources.map(src => (
            <div key={src.name} className="flex items-center justify-between p-3 rounded-lg bg-[hsl(var(--bg-elevated))]/30 border border-[hsl(var(--border))]">
              <div className="flex items-center gap-2">
                <div className={cn("h-2 w-2 rounded-full shrink-0", src.dotColor)} />
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    {src.name}
                    {src.owner === 'shared' && (
                      <span className="flex items-center gap-0.5">
                        <span className="h-1.5 w-1.5 rounded-full bg-blue-500" /><span className="h-1.5 w-1.5 rounded-full bg-pink-500" />
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-[hsl(var(--text-secondary))] tabular-nums">Now: {fmtMXN(src.current)}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold tabular-nums">{fmtMXN(src.atDelivery)}</p>
                <StatusPill status={src.status} />
              </div>
            </div>
          ))}
          {gap > 0 && (
            <div className={cn(
              'flex items-center justify-between p-3 rounded-lg border',
              !planKnown ? 'bg-red-500/5 border-red-500/20' : planFeasible ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-amber-500/5 border-amber-500/20'
            )}>
              <div>
                <p className={cn('text-sm font-bold', gapTone)}>Purchase gap</p>
                <p className="text-[11px] text-[hsl(var(--text-tertiary))]">if nothing extra is saved</p>
              </div>
              <div className="text-right">
                <p className={cn('text-sm font-bold tabular-nums', gapTone)}>{fmtMXN(gap)}</p>
                <StatusPill status={gapStatus} />
              </div>
            </div>
          )}
        </div>
      </GlassCard>

      {/* ── READINESS: plan vs actual behavior ── */}
      <WestReadinessCard data={data} />

      {/* ── SAVINGS PLAN: month-by-month to full payment ── */}
      <WestSavingsPlanCard data={data} />

      {/* ── PROJECTION CHART ── */}
      <GlassCard className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Projection</h3>
        <div className="h-56 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={projection.months}>
              <defs>
                <linearGradient id="westPaidGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0.1} />
                </linearGradient>
                <linearGradient id="westInvestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-3))" stopOpacity={0.4} />
                  <stop offset="100%" stopColor="hsl(var(--chart-3))" stopOpacity={0.1} />
                </linearGradient>
                <linearGradient id="westCryptoGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-5))" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="hsl(var(--chart-5))" stopOpacity={0.05} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: CHART.axis }} tickFormatter={(m: string) => formatMonthShort(m, { withYear: true })} interval="preserveStartEnd" />
              <YAxis className="money-axis" tick={{ fontSize: 10, fill: CHART.axis, className: 'money-tick' }} tickFormatter={v => `$${(Number(v) / 1e6).toFixed(1)}M`} />
              <Tooltip content={<WestChartTooltip />} />
              <Area type="monotone" dataKey="paid" stackId="1" stroke="hsl(var(--chart-1))" strokeWidth={1.5} fill="url(#westPaidGrad)" name="Paid" isAnimationActive={false} />
              <Area type="monotone" dataKey="investments" stackId="1" stroke="hsl(var(--chart-3))" strokeWidth={1.5} fill="url(#westInvestGrad)" name="Investments" isAnimationActive={false} />
              <Area type="monotone" dataKey="crypto" stackId="1" stroke="hsl(var(--chart-5))" strokeWidth={1} fill="url(#westCryptoGrad)" name="Crypto" isAnimationActive={false} />
              <Area type="monotone" dataKey="infonavit" stackId="1" stroke="hsl(var(--owner-b))" strokeWidth={1} fill="hsl(var(--owner-b))" fillOpacity={0.18} name={`${OWNERS[1]}'s Infonavit`} isAnimationActive={false} />
              <Line type="monotone" dataKey="property_value" stroke="hsl(var(--chart-1))" strokeDasharray="6 4" strokeWidth={1.5} dot={false} name="Property Value" isAnimationActive={false} />
              <ReferenceLine y={target} stroke="hsl(var(--chart-6))" strokeDasharray="6 4" strokeWidth={1.5}
                label={{ value: `Target ${fmtShort(target)}`, position: 'insideTopRight', fill: 'hsl(var(--chart-6))', fontSize: 11, fontWeight: 600 }} />
              {saleMonthIn(data, projection.months) && (
                <ReferenceLine x={saleMonthIn(data, projection.months) as string} stroke={CHART.cursor} strokeDasharray="3 3"
                  label={{ value: '📍 Apt. sale', position: 'top', fill: CHART.axis, fontSize: 10 }} />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3">
          <LegendItem color="bg-emerald-500" label="Direct Payments" />
          <LegendItem color="bg-blue-500" label="Investments (GBM)" />
          <LegendItem color="bg-amber-500" label="Crypto" />
          <LegendItem color="bg-pink-500" label={`${OWNERS[1]}'s Infonavit`} />
          <div className="flex items-center gap-1.5">
            <div className="h-0.5 w-4 border-t-2 border-dashed border-emerald-500" />
            <span className="text-xs text-[hsl(var(--text-secondary))]">Property Value</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="h-0.5 w-4 border-t-2 border-dashed border-red-500" />
            <span className="text-xs text-[hsl(var(--text-secondary))]">Target</span>
          </div>
        </div>
      </GlassCard>

      {/* ── SCENARIO SLIDER ── */}
      <GlassCard className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Scenarios</h3>
        <div className="flex gap-2 mb-4">
          {ratePresets.map(preset => (
            <button key={preset.label} onClick={() => setReturnRate(preset.rate)}
              className={cn(
                "flex-1 px-1 py-2 rounded-lg text-xs font-medium leading-tight sm:leading-normal transition-all border",
                Math.abs(returnRate - preset.rate) < 0.1
                  ? "border-blue-500 bg-blue-500/10 text-info"
                  : "border-[hsl(var(--border))] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--foreground))]"
              )}>
              <span className="block sm:inline">{preset.label}</span> <span className="block sm:inline">({preset.rate}%)</span>
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs text-[hsl(var(--text-secondary))]">Annual Net Return Rate (after commission)</label>
            <span className="text-sm font-bold tabular-nums">{returnRate.toFixed(1)}%</span>
          </div>
          <input type="range" min={5} max={13} step={0.1} value={returnRate}
            onChange={e => setReturnRate(parseFloat(e.target.value))}
            className="w-full h-2 rounded-full appearance-none cursor-pointer bg-[hsl(var(--bg-elevated))]
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-blue-500 [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing" />
          <div className="flex justify-between gap-2 text-[10px] text-[hsl(var(--text-tertiary))]">
            <span className="shrink-0">5%</span>
            <span className="text-center">{rateCaption}</span>
            <span className="shrink-0">13%</span>
          </div>
        </div>

        {/* Crypto growth slider */}
        <div className="space-y-2 mt-4 pt-4 border-t border-[hsl(var(--border))]">
          <div className="flex items-center justify-between">
            <label className="text-xs text-[hsl(var(--text-secondary))]">Crypto Annual Growth</label>
            <span className="text-sm font-bold tabular-nums text-warning">{cryptoGrowth.toFixed(0)}%</span>
          </div>
          <div className="flex gap-2 mb-2">
            {[
              { label: 'Bear', rate: 0 },
              { label: 'Moderate', rate: 15 },
              { label: 'Bull', rate: 40 },
            ].map(preset => (
              <button key={preset.label} onClick={() => setCryptoGrowth(preset.rate)}
                className={cn(
                  "flex-1 py-1.5 rounded-lg text-[10px] font-medium transition-all border",
                  Math.abs(cryptoGrowth - preset.rate) < 1
                    ? "border-amber-500 bg-amber-500/10 text-warning"
                    : "border-[hsl(var(--border))] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--foreground))]"
                )}>
                {preset.label} ({preset.rate}%)
              </button>
            ))}
          </div>
          <input type="range" min={-20} max={60} step={1} value={cryptoGrowth}
            onChange={e => setCryptoGrowth(parseFloat(e.target.value))}
            className="w-full h-2 rounded-full appearance-none cursor-pointer bg-[hsl(var(--bg-elevated))]
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-500 [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing" />
          <div className="flex justify-between gap-2 text-[10px] text-[hsl(var(--text-tertiary))]">
            <span>-20%</span><span>60%</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 mt-4 p-3 rounded-lg bg-[hsl(var(--bg-elevated))]/50">
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Projected Total</span>
            <p className="text-base sm:text-lg font-bold tabular-nums text-positive whitespace-nowrap">{fmtMXN(projectedTotal).replace(/ MXN$/, '')}<span className="text-[11px] sm:text-lg font-semibold sm:font-bold text-[hsl(var(--text-tertiary))] sm:text-current"> MXN</span></p>
          </div>
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Gap</span>
            <p className={cn("text-base sm:text-lg font-bold tabular-nums whitespace-nowrap", gap > 0 ? "text-red-600" : "text-positive")}>
              {gap > 0 ? <>{fmtMXN(gap).replace(/ MXN$/, '')}<span className="text-[11px] sm:text-lg font-semibold sm:font-bold text-[hsl(var(--text-tertiary))] sm:text-current"> MXN</span></> : '✅ Fully funded!'}
            </p>
          </div>
        </div>
      </GlassCard>

      {/* ── MILESTONES ── */}
      <GlassCard className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Milestones</h3>
        <div className="relative pl-7 space-y-5">
          <div className="absolute left-3 top-1 bottom-1 w-px bg-[hsl(var(--border))]" />
          {data.milestones.map((ms, i) => {
            const isDone = ms.status === 'done'
            const isAction = ms.status === 'action'
            const next = nextWestMilestone(data.milestones, data.as_of || mexicoCityToday())
            const isCurrent = ms === next && !isDone
            const isTarget = ms.status === 'target'
            return (
              <div key={i} className="relative">
                <div className={cn(
                  "absolute -left-7 top-0.5 w-[14px] h-[14px] rounded-full border-2 flex items-center justify-center",
                  isDone ? "bg-emerald-500 border-emerald-500"
                    : isAction ? "bg-warning border-warning"
                    : isCurrent && !isDone ? "bg-blue-500 border-blue-500 animate-pulse"
                    : isTarget ? "bg-violet-500 border-violet-500"
                    : "bg-[hsl(var(--background))] border-[hsl(var(--border))]"
                )}>
                  {isDone && <Check className="h-2.5 w-2.5 text-white" />}
                  {isTarget && <span className="text-[8px] text-white">🎯</span>}
                </div>
                <div>
                  <span className="text-xs font-semibold text-[hsl(var(--text-secondary))]">{formatDateShort(ms.date, { withYear: true })}</span>
                  {isAction && <span className="ml-2 text-xs font-medium text-warning">To do</span>}
                  <p className="text-sm font-medium mt-0.5">{ms.label}</p>
                </div>
              </div>
            )
          })}

          {/* Post-delivery: private-equity exit — speculative, dashed dot. Same net-at-target figure as the Stocks tab. */}
          {privateEquityExit && (
              <div className="relative opacity-70">
                <div className="absolute -left-7 top-0.5 w-[14px] h-[14px] rounded-full border-2 border-dashed border-[hsl(var(--text-tertiary))] bg-[hsl(var(--background))] flex items-center justify-center">
                  <span className="text-[8px]">🔮</span>
                </div>
                <div>
                  <span className="text-xs font-semibold text-[hsl(var(--text-secondary))]">2028–2029</span>
                  {' '}
                  <span className="text-xs font-medium tabular-nums text-warning" data-money>Est. {fmtMXN(privateEquityExit.netMXN)} net</span>
                  <p className="text-sm font-medium mt-0.5">{privateEquityExit.name} Exit Event</p>
                  <p className="text-xs text-[hsl(var(--text-secondary))] mt-0.5 leading-relaxed">
                    At ${privateEquityExit.targetPriceUsd.toFixed(2)}/share target, net of cost at today&apos;s USD rate (before ISR). Could eliminate WEST bridge financing within 12–24 months of delivery.
                  </p>
                </div>
              </div>
          )}
        </div>
      </GlassCard>

      {/* ── EQUITY OUTLOOK ── */}
      {data.property && (
        <GlassCard className="p-4 sm:p-5">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Equity Outlook</h3>

          {/* Value progression */}
          <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-1.5 sm:flex sm:gap-2 sm:flex-wrap mb-4">
            <div className="text-center px-2 sm:px-3 py-2 rounded-lg bg-[hsl(var(--bg-elevated))]/50">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Purchase</p>
              <p className="text-sm font-bold tabular-nums">{fmtShort(data.property.purchase_price)}</p>
            </div>
            <span className="text-[hsl(var(--text-tertiary))]">→</span>
            <div className="text-center px-2 sm:px-3 py-2 rounded-lg bg-[hsl(var(--bg-elevated))]/50">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Current</p>
              <p className="text-sm font-bold tabular-nums">{fmtShort(data.property.current_market_value)}</p>
              <p className="text-[10px] text-positive">+{(((data.property.current_market_value - data.property.purchase_price) / data.property.purchase_price) * 100).toFixed(1)}%</p>
            </div>
            <span className="text-[hsl(var(--text-tertiary))]">→</span>
            <div className="text-center px-2 sm:px-4 py-2 sm:py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
              <p className="text-[10px] uppercase tracking-wider text-positive">Projected</p>
              <p className="text-sm sm:text-lg font-bold tabular-nums text-positive">{fmtShort(projection.projectedPropertyValue)}</p>
            </div>
          </div>

          {/* Equity hero */}
          <div className="p-4 rounded-lg bg-emerald-500/5 border border-emerald-500/20 mb-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))] mb-1">Appreciation at Delivery</p>
            <p className="num-metric text-2xl sm:text-3xl font-bold text-positive tabular-nums">
              {fmtMXN(projection.equityAtDelivery)}
            </p>
            <p className="text-xs text-[hsl(var(--text-secondary))] mt-1">
              Projected value minus the {fmtShort(data.target)} purchase price. Equity on day one is the projected value minus whatever is still financed{gap > 0 ? ` (${fmtMXN(gap)})` : ''}.
            </p>
          </div>

          {/* Appreciation slider */}
          <div className="space-y-3">
            <div className="flex gap-2">
              {[
                { label: 'Conservative', rate: 10 },
                { label: 'Base', rate: 12.5 },
                { label: 'Optimistic', rate: 15 },
              ].map(preset => (
                <button key={preset.label} onClick={() => setAppreciationRate(preset.rate)}
                  className={cn(
                    "flex-1 px-1 py-2 rounded-lg text-xs font-medium leading-tight sm:leading-normal transition-all border",
                    Math.abs(appreciationRate - preset.rate) < 0.1
                      ? "border-emerald-500 bg-emerald-500/10 text-positive"
                      : "border-[hsl(var(--border))] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--foreground))]"
                  )}>
                  <span className="block sm:inline">{preset.label}</span> <span className="block sm:inline">({preset.rate}%)</span>
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <label className="text-xs text-[hsl(var(--text-secondary))]">Annual Appreciation</label>
              <span className="text-sm font-bold tabular-nums">{appreciationRate.toFixed(1)}%</span>
            </div>
            <input type="range" min={5} max={20} step={0.5} value={appreciationRate}
              onChange={e => setAppreciationRate(parseFloat(e.target.value))}
              className="w-full h-2 rounded-full appearance-none cursor-pointer bg-[hsl(var(--bg-elevated))]
                [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5
                [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-emerald-500 [&::-webkit-slider-thumb]:shadow-lg
                [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing" />
            <div className="flex justify-between gap-2 text-[10px] text-[hsl(var(--text-tertiary))]">
              <span>5%</span><span>20%</span>
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════
// COMPACT WEST WIDGET (Finance Overview)
// ═══════════════════════════════════════════
// ─── Projection + Scenarios — used in Portfolio tab ────────────────────────
// Shows only the chart + interactive scenario sliders (no header/funding sources/milestones)
export function WestProjectionWithScenarios() {
  const [data, setData] = useState<WestData | null>(null)
  // null until the server's assumptions arrive (never a hard-coded 9.5%)
  const [returnRate, setReturnRate] = useState<number | null>(null)
  const [cryptoGrowth, setCryptoGrowth] = useState(15)

  useEffect(() => {
    fetchWestProjection<WestData>()
      .then(d => {
        setData(d)
        if (d?.assumptions?.investment_return) setReturnRate(d.assumptions.investment_return * 100)
        if (d?.assumptions?.crypto_growth) setCryptoGrowth(d.assumptions.crypto_growth * 100)
      })
      .catch(() => null)
  }, [])

  const appreciationPct = (data?.assumptions?.appreciation_rate ?? 0.125) * 100
  const projection = useMemo(() => {
    if (!data || returnRate == null) return null
    return recalcProjection(data, returnRate, appreciationPct, cryptoGrowth)
  }, [data, returnRate, appreciationPct, cryptoGrowth])

  if (!data || !projection || returnRate == null) return null
  const { presets: ratePresets, caption: rateCaption } = rateScenarios(data)

  const target = data.target
  const projectedTotal = projection.projectedTotal
  const gap = Math.max(0, projection.gap)

  return (
    <div className="space-y-4">
      {/* ── PROJECTION CHART ── */}
      <GlassCard className="p-4 sm:p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between mb-4">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))]">Apartment Funding Projection</h3>
          <span className="text-xs text-[hsl(var(--text-tertiary))]">All funding sources · {data.months_to_delivery}mo to delivery · target {fmtMXN(target)}</span>
        </div>
        <div className="h-56 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={projection.months}>
              <defs>
                <linearGradient id="pcPaidGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.4} /><stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0.1} />
                </linearGradient>
                <linearGradient id="pcInvestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-3))" stopOpacity={0.4} /><stop offset="100%" stopColor="hsl(var(--chart-3))" stopOpacity={0.1} />
                </linearGradient>
                <linearGradient id="pcCryptoGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--chart-5))" stopOpacity={0.3} /><stop offset="100%" stopColor="hsl(var(--chart-5))" stopOpacity={0.05} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: CHART.axis }} tickFormatter={(m: string) => formatMonthShort(m, { withYear: true })} interval="preserveStartEnd" />
              <YAxis className="money-axis" tick={{ fontSize: 10, fill: CHART.axis, className: 'money-tick' }} tickFormatter={(v: number) => `$${(v / 1e6).toFixed(1)}M`} />
              <Tooltip content={<WestChartTooltip />} />
              <Area type="monotone" dataKey="paid" stackId="1" stroke="hsl(var(--chart-1))" strokeWidth={1.5} fill="url(#pcPaidGrad)" name="Direct Payments" isAnimationActive={false} />
              <Area type="monotone" dataKey="investments" stackId="1" stroke="hsl(var(--chart-3))" strokeWidth={1.5} fill="url(#pcInvestGrad)" name="Investments (GBM)" isAnimationActive={false} />
              <Area type="monotone" dataKey="crypto" stackId="1" stroke="hsl(var(--chart-5))" strokeWidth={1} fill="url(#pcCryptoGrad)" name="Crypto" isAnimationActive={false} />
              <Area type="monotone" dataKey="infonavit" stackId="1" stroke="hsl(var(--owner-b))" strokeWidth={1} fill="hsl(var(--owner-b))" fillOpacity={0.18} name={`${OWNERS[1]}'s Infonavit`} isAnimationActive={false} />
              <Line type="monotone" dataKey="property_value" stroke="hsl(var(--chart-1))" strokeDasharray="6 4" strokeWidth={1.5} dot={false} name="Property Value" isAnimationActive={false} />
              <ReferenceLine y={target} stroke="hsl(var(--chart-6))" strokeDasharray="6 4" strokeWidth={1.5}
                label={{ value: `Target ${fmtShort(target)}`, position: 'insideTopRight', fill: 'hsl(var(--chart-6))', fontSize: 11, fontWeight: 600 }} />
              {saleMonthIn(data, projection.months) && (
                <ReferenceLine x={saleMonthIn(data, projection.months) as string} stroke={CHART.cursor} strokeDasharray="3 3"
                  label={{ value: '📍 Apt. sale', position: 'top', fill: CHART.axis, fontSize: 10 }} />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3">
          <LegendItem color="bg-emerald-500" label="Direct Payments" />
          <LegendItem color="bg-blue-500" label="Investments (GBM)" />
          <LegendItem color="bg-amber-500" label="Crypto" />
          <LegendItem color="bg-pink-500" label={`${OWNERS[1]}'s Infonavit`} />
          <div className="flex items-center gap-1.5">
            <div className="h-0.5 w-4 border-t-2 border-dashed border-emerald-500" />
            <span className="text-xs text-[hsl(var(--text-secondary))]">Property Value</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="h-0.5 w-4 border-t-2 border-dashed border-red-500" />
            <span className="text-xs text-[hsl(var(--text-secondary))]">Target</span>
          </div>
        </div>
      </GlassCard>

      {/* ── SCENARIO SLIDERS ── */}
      <GlassCard className="p-4 sm:p-5">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-[hsl(var(--text-secondary))] mb-4">Scenarios</h3>
        <div className="flex gap-2 mb-4">
          {ratePresets.map(p => (
            <button key={p.label} onClick={() => setReturnRate(p.rate)}
              className={cn("flex-1 px-1 py-2 rounded-lg text-xs font-medium leading-tight sm:leading-normal transition-all border",
                Math.abs(returnRate - p.rate) < 0.1
                  ? "border-blue-500 bg-blue-500/10 text-info"
                  : "border-[hsl(var(--border))] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--foreground))]"
              )}><span className="block sm:inline">{p.label}</span> <span className="block sm:inline">({p.rate}%)</span></button>
          ))}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs text-[hsl(var(--text-secondary))]">Annual Net Return Rate (after commission)</label>
            <span className="text-sm font-bold tabular-nums">{returnRate.toFixed(1)}%</span>
          </div>
          <input type="range" min={5} max={13} step={0.1} value={returnRate} onChange={e => setReturnRate(parseFloat(e.target.value))}
            className="w-full h-2 rounded-full appearance-none cursor-pointer bg-[hsl(var(--bg-elevated))]
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-blue-500 [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing" />
          <div className="flex justify-between text-[10px] text-[hsl(var(--text-tertiary))]">
            <span className="shrink-0">5%</span><span className="text-center">{rateCaption}</span><span className="shrink-0">13%</span>
          </div>
        </div>
        <div className="space-y-2 mt-4 pt-4 border-t border-[hsl(var(--border))]">
          <div className="flex items-center justify-between">
            <label className="text-xs text-[hsl(var(--text-secondary))]">Crypto Annual Growth</label>
            <span className="text-sm font-bold tabular-nums text-warning">{cryptoGrowth.toFixed(0)}%</span>
          </div>
          <div className="flex gap-2 mb-2">
            {[{ label: 'Bear (0%)', rate: 0 }, { label: 'Moderate (15%)', rate: 15 }, { label: 'Bull (40%)', rate: 40 }].map(p => (
              <button key={p.label} onClick={() => setCryptoGrowth(p.rate)}
                className={cn("flex-1 py-1.5 rounded-lg text-[10px] font-medium transition-all border",
                  Math.abs(cryptoGrowth - p.rate) < 1
                    ? "border-amber-500 bg-amber-500/10 text-warning"
                    : "border-[hsl(var(--border))] text-[hsl(var(--text-secondary))] hover:text-[hsl(var(--foreground))]"
                )}>{p.label}</button>
            ))}
          </div>
          <input type="range" min={-20} max={60} step={1} value={cryptoGrowth} onChange={e => setCryptoGrowth(parseFloat(e.target.value))}
            className="w-full h-2 rounded-full appearance-none cursor-pointer bg-[hsl(var(--bg-elevated))]
              [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-500 [&::-webkit-slider-thumb]:shadow-lg
              [&::-webkit-slider-thumb]:cursor-grab [&::-webkit-slider-thumb]:active:cursor-grabbing" />
          <div className="flex justify-between gap-2 text-[10px] text-[hsl(var(--text-tertiary))]"><span>-20%</span><span>60%</span></div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 mt-4 p-3 rounded-lg bg-[hsl(var(--bg-elevated))]/50">
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Projected Total</span>
            <p className="text-base sm:text-lg font-bold tabular-nums text-positive whitespace-nowrap">{fmtMXN(projectedTotal).replace(/ MXN$/, '')}<span className="text-[11px] sm:text-lg font-semibold sm:font-bold text-[hsl(var(--text-tertiary))] sm:text-current"> MXN</span></p>
          </div>
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--text-tertiary))]">Gap</span>
            <p className={cn("text-base sm:text-lg font-bold tabular-nums whitespace-nowrap", gap > 0 ? "text-red-600" : "text-positive")}>
              {gap > 0 ? <>{fmtMXN(gap).replace(/ MXN$/, '')}<span className="text-[11px] sm:text-lg font-semibold sm:font-bold text-[hsl(var(--text-tertiary))] sm:text-current"> MXN</span></> : '✅ Fully funded!'}
            </p>
          </div>
        </div>
      </GlassCard>
    </div>
  )
}
