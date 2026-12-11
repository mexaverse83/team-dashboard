'use client'
import Link from 'next/link'
import { ArrowUpRight, Wallet } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { formatDateShort, formatMoney } from '@/lib/format'
import { cashOutlook, plannedPayments } from '@/lib/household-plan'
import type { Forecast } from '../command-center/types'
import type { Planner } from './use-plan'

export function Coverage({ plan, forecast, today }: { plan: Planner; forecast?: Forecast; today: string }) {
  const outlook = !plan.query.error && forecast && cashOutlook(plan.entries, forecast.series, today)
  const risk = outlook && outlook.low < 0
  const next = [...(forecast?.events ?? []), ...plannedPayments(plan.query.error ? [] : plan.entries)]
    .filter((e) => e.date >= today && e.amount_mxn < 0)
    .sort((a, b) => a.date.localeCompare(b.date))[0]
  return (
    <Card
      className={
        'flex min-w-0 flex-col justify-between gap-4 rounded-2xl sm:p-6 ' +
        (risk ? 'order-first border-warning/60 bg-warning-bg lg:order-none' : '')
      }
    >
      <Link href="/finance/plan" className="flex items-center justify-between text-sm font-semibold">
        <span className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-primary" />
          Cash outlook
        </span>
        <ArrowUpRight className="h-4 w-4" />
      </Link>
      {outlook ? (
        <div>
          <p className={risk ? 'text-negative' : 'text-fg'}>
            <span data-money className="num-metric text-3xl font-semibold">
              {formatMoney(outlook.low)}
            </span>
          </p>
          <p className="text-sm text-fg-secondary">
            {risk ? 'Projected shortfall' : 'Lowest projected free cash'} · {formatDateShort(outlook.date)}
          </p>
          <p className="mt-1 text-label text-fg-tertiary">{outlook.points.length} days · after reserves and payments</p>
        </div>
      ) : (
        <div>
          <p className="font-semibold">
            {plan.query.loading
              ? 'Checking balances…'
              : plan.query.error
                ? 'Cash balances unavailable'
                : forecast
                  ? 'Check payment coverage'
                  : 'Forecast unavailable'}
          </p>
          <p className="mt-1 text-label text-fg-secondary">Compare scheduled bills with cash outside your reserve.</p>
          <Link
            href="/finance/plan?view=accounts"
            className="mt-1 inline-flex min-h-11 items-center text-sm text-primary"
          >
            Confirm today’s available cash <ArrowUpRight className="ml-1 h-4 w-4" />
          </Link>
        </div>
      )}
      <Link
        href="/finance/plan?view=calendar"
        className="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm"
      >
        <span className="min-w-0">
          <span className="block text-label text-fg-secondary">
            {next ? 'Next payment · ' + formatDateShort(next.date) : 'Calendar'}
          </span>
          <span className="block truncate font-medium">
            {next?.name || (forecast ? 'View upcoming cash flow' : 'Forecast unavailable')}
          </span>
        </span>
        {next && (
          <strong className="num" data-money>
            {formatMoney(-next.amount_mxn)}
          </strong>
        )}
      </Link>
    </Card>
  )
}
