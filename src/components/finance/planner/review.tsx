'use client'
import { useFinanceData } from '@/hooks/use-finance-data'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { formatDateShort, formatDelta, formatMoney } from '@/lib/format'
import { OWNERS } from '@/lib/owners'
import { type Planner, readFinance } from './use-plan'
import type { SummaryResponse } from '@/lib/summary/types'
import Link from 'next/link'

export function Review({ plan, summary, today }: { plan: Planner; summary: SummaryResponse; today: string }) {
  const saved = plan.entries.filter((e) => e.kind === 'forecast').sort((a, b) => b.date.localeCompare(a.date))
  const tasks = plan.entries
    .filter((e) => e.kind === 'review')
    .sort((a, b) => Number(a.done) - Number(b.done) || a.date.localeCompare(b.date))
  const history = useFinanceData(
    'review:months',
    readFinance<{ data: { month: string; net_savings: number }[] }>('monthly-savings?owner=total&months=12'),
  )
  const mp = summary.month_projection
  const previous = saved.find((e) => e.date.startsWith(summary.current_month.month) && e.date < today)
  const captured = saved.some((e) => e.date === today)
  const moved = plan.entries.reduce(
    (n, e) =>
      e.kind === 'move' && e.purpose === 'WEST' && e.date.startsWith(summary.current_month.month) ? n + e.amount : n,
    0,
  )
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Review together" description="Assign a follow-up, add the date and check it off together." />
        {tasks.map((t) => (
          <label className="plan-row cursor-pointer" key={t.id}>
            <span className="flex items-center gap-3">
              <input
                className="h-5 w-5"
                type="checkbox"
                checked={t.done}
                disabled={!plan.ready}
                onChange={() => plan.change({ ...t, done: !t.done })}
              />
              <span className={t.done ? 'line-through opacity-60' : ''}>{t.label}</span>
            </span>
            <span className="shrink-0 text-label text-fg-secondary">
              {t.owner} · {formatDateShort(t.date)}
            </span>
          </label>
        ))}
        <form
          className="mt-3 grid grid-cols-2 gap-3"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            const data = new FormData(form)
            if (
              await plan.change({
                kind: 'review',
                id: crypto.randomUUID(),
                done: false,
                date: String(data.get('date')),
                owner: String(data.get('owner')),
                label: String(data.get('task')).trim(),
              })
            )
              form.reset()
          }}
        >
          <label className="plan-field col-span-2">
            Next action
            <input name="task" maxLength={120} placeholder="Check the latest statement" required />
          </label>
          <label className="plan-field">
            Assigned to
            <select name="owner">
              {OWNERS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label className="plan-field">
            Due
            <input type="date" name="date" defaultValue={today} required />
          </label>
          <Button type="submit" disabled={!plan.ready} className="col-span-2">
            Add action
          </Button>
        </form>
      </Card>
      <Card>
        <CardHeader
          title="Month close"
          description="Reconcile before the scheduled close. Goal allocations come from net savings. Confirm actual deposits separately."
        />
        <Link className="plan-row" href="/finance/transactions">
          1. Match statement purchases →
        </Link>
        <Link className="plan-row" href="/finance/income">
          2. Check income received <span data-money>{formatMoney(mp.income_received)}</span>
        </Link>
        <Link className="plan-row" href="/finance/plan?view=accounts">
          3. Verify WEST transfers <span data-money>{formatMoney(moved)} logged</span>
        </Link>
        <Link className="plan-row" href="/finance/goals">
          4. Review allocations →
        </Link>
        <Link className="plan-row" href="/finance/reports">
          5. Compare closed months →
        </Link>
      </Card>
      <Card className="xl:col-span-2">
        <CardHeader
          title="Forecast accuracy"
          description="Save today’s outlook and compare it with the recorded month-end result."
        />
        {previous && (
          <div data-money className="mb-4 space-y-2 rounded-xl bg-surface-2 p-4 text-sm">
            <p>
              Since {formatDateShort(previous.date)}, projected savings changed by{' '}
              {formatDelta(mp.projected_savings - previous.expected)}.
            </p>
            <p>
              Expected income {formatDelta(mp.expected_income - previous.income)} · projected spending{' '}
              {formatDelta(mp.projected_spend - previous.spending)}
            </p>
          </div>
        )}
        <Button
          disabled={!plan.ready || captured}
          onClick={() =>
            plan.change({
              kind: 'forecast',
              label: 'Savings estimate',
              date: today,
              id: 'forecast-' + today,
              expected: mp.projected_savings,
              spending: mp.projected_spend,
              income: mp.expected_income,
            })
          }
        >
          {captured ? 'Saved today' : 'Save today’s forecast'}
        </Button>
        {history.error && <p role="alert">Closed months unavailable</p>}
        {saved.map((e) => {
          const actual = history.data?.data?.find((h) => h.month.slice(0, 7) === e.date.slice(0, 7))?.net_savings
          return (
            <div key={e.id} className="plan-row">
              <span>{formatDateShort(e.date, { withYear: true })}</span>
              <span data-money>
                {formatMoney(e.expected)} projected ·{' '}
                {actual != null
                  ? formatMoney(actual) + ' recorded (' + formatDelta(actual - e.expected) + ')'
                  : 'No matching close'}
              </span>
            </div>
          )
        })}
      </Card>
    </div>
  )
}
