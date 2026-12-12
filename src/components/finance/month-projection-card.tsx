'use client'

import Link from 'next/link'
import { ArrowUpRight, ChevronDown, House, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ProgressBar } from '@/components/ui/progress-bar'
import { formatMoney } from '@/lib/format'
import { OWNERS, canonicalOwner } from '@/lib/owners'
import type { SummaryVariable } from '@/lib/summary/types'
import { cn } from '@/lib/utils'
import type { HomeWestPlan } from './command-center/west-plan'

export interface MonthProjection {
  expected_income: number
  income_received?: number
  income_still_scheduled?: number
  spent_so_far: number
  projected_spend: number
  projected_savings: number
  method?: string
}

interface ProjectionProps {
  projection?: MonthProjection | null
  /** undefined = still loading, null = unavailable. */
  westPlan?: HomeWestPlan | null
  monthLabel: string
}

interface SpendingProps {
  monthLabel: string
  spent: number
  variable?: SummaryVariable
  ownerSpend?: Record<string, number> | null
  highlightOwner?: string | null
}

const apartmentPrompt = 'Review our spending this month against our monthly WEST apartment savings plan. What is the one change that would help most? Use our actual categories and upcoming bills, show the MXN impact, and flag any missing data. Keep it short.'

function Money({ value }: { value: number }) {
  return <span className="font-semibold tabular-nums" data-money>{formatMoney(value)}</span>
}

export function MonthProjectionCard({ projection, westPlan, monthLabel }: ProjectionProps) {
  const savings = projection?.projected_savings
  const target = westPlan?.capacity_target
  const difference = savings != null && target != null ? savings - target : null
  const deficit = savings != null && savings < 0
  const fullTarget = westPlan && westPlan.month_target > westPlan.capacity_target ? westPlan.month_target : null

  return (
    <Card padding="none" className="spend-hero flex flex-col overflow-hidden" aria-labelledby="month-hero-title">
      <div className="flex-1 p-4 sm:p-5">
        <h2 id="month-hero-title" className="flex items-center gap-2 font-semibold text-fg">
          <Link href="/finance/apartment" className="inline-flex min-h-11 items-center gap-2 -my-2 hover:text-primary">
            <House className="size-5 text-primary" aria-hidden="true" />WEST apartment · {monthLabel}
            <ArrowUpRight className="size-4 text-fg-secondary" aria-hidden="true" />
          </Link>
        </h2>
        {savings != null ? (
          <>
            <p className="mt-4 text-sm text-fg-secondary">{deficit ? 'Expected shortfall after expenses' : 'Expected household savings'}</p>
            <p className={cn('num-metric mt-1 text-4xl font-semibold tracking-tight sm:text-5xl', deficit && 'text-negative')} data-money>
              {formatMoney(Math.abs(savings))}
            </p>
            {difference != null && target != null && (
              <>
                <ProgressBar className="mt-4 h-2" value={savings} max={target}
                  tone={deficit ? 'negative' : difference < 0 ? 'warning' : 'positive'}
                  label="Projected savings vs the WEST plan"
                  valueText={`${formatMoney(savings)} projected against a monthly plan of ${formatMoney(target)}`} />
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {difference === 0 ? 'Right on' : (
                    <span className={cn('font-medium', deficit ? 'text-negative' : difference < 0 ? 'text-warning' : 'text-positive')}>
                      <Money value={Math.abs(difference)} /> {difference < 0 ? 'below' : 'above'}
                    </span>
                  )} the <Money value={target} /> monthly plan.
                  {fullTarget && difference >= 0 && savings < fullTarget && ' The full purchase and furnishing goal is higher.'}
                </p>
              </>
            )}
          </>
        ) : <p className="mt-4 text-sm text-fg-secondary">This month’s savings forecast is unavailable.</p>}
        {westPlan === undefined ? <div aria-label="Loading WEST plan" className="mt-3 h-3 w-2/3 animate-pulse rounded bg-surface-3" />
          : !westPlan && <p className="mt-3 text-sm text-fg-secondary">Apartment target unavailable.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button asChild className="h-11 w-full sm:w-auto"><Link href="/finance/apartment">October 2027 payoff <ArrowUpRight className="size-4" aria-hidden /></Link></Button>
          <Button asChild variant="secondary" className="h-11 w-full sm:w-auto">
            <Link href={`/finance/ask?prompt=${encodeURIComponent(apartmentPrompt)}`}>
              <Sparkles className="size-4" aria-hidden="true" />Ask Mona what to change
            </Link>
          </Button>
        </div>
      </div>
      {projection && (
        <details className="group border-t border-border px-4 text-sm text-fg-secondary sm:px-5">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium">
            How the forecast works <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-2 pb-4 leading-relaxed">
            <p>Expected income of <Money value={projection.expected_income} /> minus estimated expenses of <Money value={projection.projected_spend} /> for all of {monthLabel}.
              {projection.income_still_scheduled != null && projection.income_still_scheduled > 0 && <> Income includes <Money value={projection.income_still_scheduled} /> still due.</>}
              {' '}This estimate doesn’t tell you how much has been transferred to the apartment fund.</p>
            {westPlan && <p>The monthly plan reflects what your household expects to be able to save.
              {fullTarget && <> Covering the purchase and furniture in full would require <Money value={fullTarget} /> this month under the current plan.</>}</p>}
          </div>
        </details>
      )}
    </Card>
  )
}

export function HouseholdSpendingCard({ monthLabel, spent, variable, ownerSpend, highlightOwner }: SpendingProps) {
  const over = variable && variable.left < 0
  return (
    <Card className="flex flex-col gap-4 border-t-4 border-t-[var(--board-purple)]">
      <h2 className="font-semibold text-fg">Household spending · {monthLabel}</h2>
      <div>
        <Link href="/finance/transactions" className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm text-fg-secondary hover:text-primary">
          <span className="inline-flex items-center gap-1">Spent so far <ArrowUpRight className="size-4" aria-hidden="true" /></span>
          <span className="text-2xl text-fg"><Money value={spent} /></span>
        </Link>
        {ownerSpend && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-label text-fg-secondary" aria-label="Spent this month by owner">
            {OWNERS.map(owner => (
              <span key={owner} className={cn(highlightOwner === owner && 'font-semibold text-primary')}>
                {owner} <Money value={Object.entries(ownerSpend).find(([name]) => canonicalOwner(name) === owner)?.[1] ?? 0} />
              </span>
            ))}
          </div>
        )}
      </div>
      <Link href="/finance/budgets" className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 border-t border-border pt-3 text-sm text-fg-secondary hover:text-primary">
        <span className="inline-flex items-center gap-1">
          {variable && variable.budget > 0 ? (over ? 'Over everyday budget' : 'Everyday budget left') : 'Review budgets'}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </span>
        {variable && variable.budget > 0 && (
          <span className={cn('text-2xl', over ? 'text-negative' : 'text-fg')}><Money value={Math.abs(variable.left)} /></span>
        )}
      </Link>
      {variable && variable.budget > 0 && (
        <p className="text-sm leading-relaxed text-fg-secondary">
          You’ve spent <Money value={variable.spent} /> of <Money value={variable.budget} /> on everyday expenses like groceries and dining out.
        </p>
      )}
    </Card>
  )
}
