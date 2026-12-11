'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronDown, Calculator } from 'lucide-react'
import { calculateDailyPlan } from '@/lib/daily-plan'
import { calculateSpendingRoom } from '@/lib/spending-room'
import { buildDeterministicBrief } from '@/lib/deterministic-brief'
import { addDaysKey, mexicoCityDateParts, mexicoCityToday } from '@/lib/dates'
import { EMPTY_VALUE, formatCompact, formatMoney, formatWeekdayShort } from '@/lib/format'
import { controllableBudgetRows } from '@/lib/controllable-categories'
import type { Summary } from './command-center/types'

const money = (amount: number) => formatMoney(amount)

/** "Sat Oct 31": the last day the weekly room covers (Sunday or month end). */
function fallbackThroughLabel(summary: Summary): { label: string; days: number } {
  const mx = mexicoCityDateParts()
  const today = mexicoCityToday()
  const daysLeftMonth = Math.max(1, summary.current_month.days_in_month - summary.current_month.day_of_month + 1)
  const days = Math.min(daysLeftMonth, mx.dayOfWeek === 0 ? 1 : 8 - mx.dayOfWeek)
  return { label: formatWeekdayShort(addDaysKey(today, days - 1)).replace(',', ''), days }
}

export function DailySpendingPlan({
  summary,
  westTarget,
  ownerSpent,
}: {
  summary: Summary
  westTarget: number | null
  /** You mode: the viewer's spend so far this month. */
  ownerSpent?: { owner: string; amount: number } | null
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const plan = calculateDailyPlan(summary, westTarget)
  const room = calculateSpendingRoom(summary)
  const variable = summary.variable
  // One signed number for Today and This week, the same one Mona quotes (W3):
  // the deterministic brief reads summary.variable when present and otherwise
  // nets overruns against what's left, so an over-budget category can't hide.
  const briefWeek = buildDeterministicBrief(summary).week
  const fallback = fallbackThroughLabel(summary)
  const weekLeft = briefWeek.left
  const through = variable?.through_label || briefWeek.through_label || fallback.label
  const weekDays = Math.max(1, variable?.week_days_left ?? variable?.days_left ?? fallback.days)
  const today = weekLeft > 0 ? Math.round(weekLeft / weekDays) : 0

  const rows = controllableBudgetRows(summary.current_month.budget_vs_actual)
  const budget = variable?.budget ?? rows.reduce((sum, r) => sum + r.budget, 0)
  const remaining = variable?.left ?? plan.variable_left
  const fraction = budget ? Math.max(0, Math.min(1, remaining / budget)) : 0
  const toggle = (id: string) => ({
    'aria-expanded': expanded === id,
    'aria-controls': 'daily-plan-explanation',
    onClick: () => setExpanded((current) => (current === id ? null : id)),
  })
  return (
    <section
      aria-labelledby="spend-heading"
      className="spend-hero relative flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border p-5 sm:p-7"
    >
      <h2 id="spend-heading" className="sr-only">
        Can we spend?
      </h2>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <button type="button" {...toggle('week')} className="text-left">
            <span className="flex items-center gap-1 text-sm font-medium text-fg-secondary">
              {weekLeft < 0 ? 'This month' : 'This week'} · Household <ChevronDown className="h-4 w-4" />
            </span>
            <span
              data-money
              className={
                'num-metric my-2 block break-all text-[clamp(2rem,6vw,3.65rem)] font-semibold leading-none tracking-[-0.05em] ' +
                (weekLeft < 0 ? 'text-negative' : 'text-fg')
              }
            >
              {budget ? money(weekLeft) : EMPTY_VALUE}
            </span>
            <span className="block text-sm text-fg-secondary">
              {!budget
                ? 'Set an everyday budget'
                : weekLeft < 0
                  ? 'everyday budgets over'
                  : 'Budget left through ' + through}
            </span>
            {budget > 0 && (
              <span data-money className="mt-1 block text-label text-fg-secondary">
                {money(Math.abs(remaining))} {remaining < 0 ? 'over this month' : 'left this month'}
              </span>
            )}
          </button>
        </div>
        {budget > 0 && (
          <div className="relative flex aspect-square w-[30%] max-w-36 shrink-0 items-center justify-center">
            <svg viewBox="0 0 120 120" className="absolute inset-0 h-full w-full" aria-hidden="true">
              {Array.from({ length: 60 }, (_, i) => (
                <path
                  key={i}
                  d="M60 4v12"
                  strokeWidth="2.7"
                  strokeLinecap="round"
                  className={i < Math.round(60 * fraction) ? 'stroke-primary' : 'stroke-current opacity-15'}
                  transform={'rotate(' + i * 6 + ' 60 60)'}
                />
              ))}
            </svg>
            <div className="text-center" aria-label="Monthly budget remaining">
              <strong className="num block text-center text-base sm:text-2xl">{Math.round(fraction * 100)}%</strong>
              <span className="block text-micro leading-tight text-fg-secondary">left</span>
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <button type="button" {...toggle('today')} className="text-left text-label text-fg-secondary">
          Today’s pace <ChevronDown className="inline h-3 w-3" />
          <span className="num-metric block text-xl font-semibold text-fg" data-money>
            {budget ? money(today) : EMPTY_VALUE}
          </span>
          {weekLeft < 0 && <span>pause extras until {through}</span>}
        </button>
        <Link
          className="btn-primary inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold"
          href="/finance/plan?view=scenarios"
        >
          <Calculator className="h-4 w-4" />
          Try a purchase
        </Link>
      </div>
      {ownerSpent && (
        <p className="text-sm text-fg-secondary">
          {ownerSpent.owner} spent <span data-money>{formatCompact(ownerSpent.amount)}</span> this month
        </p>
      )}
      {expanded && (
        <div
          data-money
          id="daily-plan-explanation"
          className="border-t border-border bg-surface-2 px-4 py-3 text-label leading-relaxed text-fg-secondary sm:px-5"
        >
          {expanded === 'today' && (
            <p>
              {weekLeft >= 0
                ? `This week’s ${money(weekLeft)} spread over its ${weekDays} day${weekDays === 1 ? '' : 's'}, today included. This spending is already in the plan.`
                : `Everyday budgets are already over for the month, so nothing more fits the plan today. Anything extra comes out of savings.`}
            </p>
          )}
          {expanded === 'week' && (
            <p>
              {weekLeft < 0
                ? `Everyday budgets are ${money(-weekLeft)} over for the whole month. Pause discretionary spend through ${through}; anything more comes out of savings.`
                : `${money(weekLeft)} of everyday budget left through ${through} (${weekDays} day${weekDays === 1 ? '' : 's'}, today included). It already includes today’s amount; don’t add the two.`}
            </p>
          )}
          <p data-money className="mt-2">
            {money(remaining)} of {money(budget)} left this month. {money(room.income)} expected income less{' '}
            {money(room.spent)} spent, {money(room.reserved)} reserved and {money(room.goalNeed)} for goals leaves{' '}
            {money(room.freeMonth)} outside the plan. This is a forecast.
          </p>
          <Link
            href={`/finance/budgets?month=${summary.current_month.month}`}
            className="mt-2 inline-flex min-h-9 items-center gap-1 font-semibold text-fg"
          >
            Review budgets <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}
    </section>
  )
}
