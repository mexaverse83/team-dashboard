'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Card, CardHeader } from '@/components/ui/card'
import { availableCash, type PlanEntry } from '@/lib/household-plan'
import { formatDateShort, formatMoney } from '@/lib/format'
import { parseLocalDateKey } from '@/lib/dates'
import { bbvaCycleFor, bbvaCycleToPay } from '@/lib/payment-methods'
import type { Forecast } from '../command-center/types'
import type { ForecastEvent } from '../bills-timeline'

const links: Record<ForecastEvent['type'], string> = {
  recurring_income: 'income',
  income: 'income',
  subscription: 'subscriptions',
  msi: 'installments',
  debt: 'debt',
  planned_expense: 'plan?view=accounts',
  baby: 'family',
  west: 'investments?tab=Real%20Estate',
}

export function CalendarGrid({
  entries,
  events,
  series,
  today,
}: {
  entries: PlanEntry[]
  events: ForecastEvent[]
  series: Forecast['series']
  today: string
}) {
  const [selected, setSelected] = useState(today)
  const start = series[0]?.date === today ? availableCash(entries, today) : null
  const day = series.find((s) => s.date === selected) ?? series[0]
  if (!day) return null
  const cut = bbvaCycleFor(today).cut
  const due = bbvaCycleToPay(today).due
  const cards = (date: string) => (date === cut ? 'BBVA cutoff' : date === due ? 'Estimated BBVA due date' : '')
  const items = events.filter((e) => e.date === day.date)
  const offset = (parseLocalDateKey(series[0].date).getDay() + 6) % 7
  return (
    <Card>
      <CardHeader
        title="Payment calendar"
        description="Select a date for details. Dots mark scheduled activity and card milestones."
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="grid grid-cols-7 gap-y-1 text-center text-sm">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((label, i) => (
            <span className="mb-2 text-label text-fg-tertiary" key={i}>
              {label}
            </span>
          ))}
          {series.map((d, i) => {
            const marked = events.some((e) => e.date === d.date) || cards(d.date)
            const active = day.date === d.date
            return (
              <button
                key={d.date}
                type="button"
                aria-pressed={active}
                aria-label={formatDateShort(d.date) + (marked ? ' · has activity' : '')}
                onClick={() => setSelected(d.date)}
                style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
                className={
                  'flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl ' +
                  (active ? 'bg-primary text-primary-fg' : 'hover:bg-surface-2')
                }
              >
                <span>{d.date.endsWith('-01') || i === 0 ? formatDateShort(d.date) : Number(d.date.slice(8))}</span>
                <span className={'h-1 w-1 rounded-full ' + (marked ? (active ? 'bg-current' : 'bg-primary') : '')} />
              </button>
            )
          })}
        </div>
        <div className="rounded-xl bg-surface-2 p-4" aria-live="polite">
          <h3 className="font-semibold">{formatDateShort(day.date, { withYear: true })}</h3>
          {cards(day.date) && (
            <Link className="plan-row" href="/finance/transactions">
              {cards(day.date)} →
            </Link>
          )}
          {items.map((e, i) => (
            <Link key={i} className="plan-row" href={'/finance/' + links[e.type]}>
              <span>{e.name} ↗</span>
              <span data-money>{formatMoney(e.amount_mxn, { sign: 'always' })}</span>
            </Link>
          ))}
          {!items.length && <p className="my-3 text-sm text-fg-secondary">No scheduled payments or deposits.</p>}
          <div className="plan-row">
            <span>Daily change including typical spend</span>
            <strong data-money>{formatMoney(day.net, { sign: 'always' })}</strong>
          </div>
          <div className="plan-row">
            <span>{start == null ? 'Cumulative change' : 'Projected free cash'}</span>
            <strong data-money>{formatMoney((start ?? 0) + day.running_balance)}</strong>
          </div>
          <p className="mt-2 text-label text-fg-secondary">
            Card dates are estimates. Only scheduled amounts affect this forecast.
          </p>
        </div>
      </div>
    </Card>
  )
}
