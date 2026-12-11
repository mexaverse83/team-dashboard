'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { formatDateShort, formatMoney } from '@/lib/format'
import { type Entry } from '@/lib/household-plan'
import { Coverage } from './coverage'
import type { Forecast } from '../command-center/types'
import type { Planner } from './use-plan'

export function Accounts({ plan, forecast, today }: { plan: Planner; forecast?: Forecast; today: string }) {
  const [editing, setEditing] = useState<Entry<'account'> | null>(null)
  const accounts = plan.entries.filter((e) => e.kind === 'account')
  const records = plan.entries
    .filter((e) => e.kind === 'move' || e.kind === 'payment')
    .sort((a, b) => b.date.localeCompare(a.date))
  const [mode, setMode] = useState('payment')
  const [balance, setBalance] = useState('')
  function edit(entry: Entry<'account'> | null) {
    setEditing(entry)
    setBalance(entry ? String(entry.balance) : '')
  }
  return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader
          title="Available accounts"
          description="Use opening balances before today’s activity. Exclude investments and the emergency fund. Confirm each account daily."
        />
        {accounts.map((e) => (
          <div key={e.id} className="plan-row">
            <button
              onClick={() => edit(e)}
              className="flex min-h-16 flex-1 items-center justify-between gap-2 text-left"
            >
              <span>
                {e.label}
                <span className="block text-label text-fg-secondary">
                  {e.date === today ? 'Confirmed today' : 'Update · ' + formatDateShort(e.date)}
                </span>
              </span>
              <span data-money className="text-right">
                {formatMoney(e.balance)}
                <span className="block text-label text-fg-secondary">{formatMoney(e.protected)} protected</span>
              </span>
            </button>
            <Button variant="secondary" size="sm" onClick={() => edit(e)}>
              Update
            </Button>
          </div>
        ))}
        <form
          key={editing?.id ?? 'new'}
          className="mt-3 grid grid-cols-2 gap-3"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = event.currentTarget
            const fd = new FormData(form)
            if (
              await plan.change({
                id: editing?.id || crypto.randomUUID(),
                kind: 'account',
                label: String(fd.get('label')).trim(),
                date: today,
                balance: Number(balance),
                protected: Number(fd.get('protected')),
              })
            ) {
              edit(null)
              form.reset()
            }
          }}
        >
          <label className="plan-field col-span-2">
            Account nickname
            <input name="label" defaultValue={editing?.label} maxLength={64} required placeholder="Checking" />
          </label>
          <label className="plan-field">
            Opening MXN
            <input
              type="number"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
              step=".01"
              min="0"
              required
            />
          </label>
          <label className="plan-field">
            Protected MXN
            <input
              name="protected"
              type="number"
              defaultValue={editing?.protected ?? 0}
              max={balance || undefined}
              step=".01"
              min="0"
              required
            />
          </label>
          <div className="col-span-2 flex flex-wrap gap-2">
            <Button type="submit" disabled={!plan.ready}>
              {editing ? 'Confirm balance' : 'Add account'}
            </Button>
            {editing && (
              <>
                <Button variant="secondary" onClick={() => edit(null)}>
                  Cancel
                </Button>
                <Button
                  variant="ghost"
                  disabled={!plan.ready}
                  onClick={async () => {
                    if (window.confirm('Remove this account from the plan?') && (await plan.change(editing, true)))
                      edit(null)
                  }}
                >
                  Remove
                </Button>
              </>
            )}
          </div>
        </form>
      </Card>
      <div className="space-y-4">
        <Coverage plan={plan} forecast={forecast} today={today} />
        <p className="text-label leading-relaxed text-fg-secondary">
          Estimates use scheduled activity, manually planned payments and typical everyday spending. Review dates and
          any untracked card balances before relying on coverage.
        </p>
      </div>
      <Card id="schedule" className="scroll-mt-20 xl:col-span-2">
        <CardHeader
          title="Payments & transfers"
          description="Add an obligation missing from the calendar or record a completed move between accounts."
        />
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = event.currentTarget
            const fd = new FormData(form)
            const input = (key: string) => String(fd.get(key)).trim()
            const fields = {
              id: crypto.randomUUID(),
              date: input('date'),
              label: input('label'),
              amount: Number(fd.get('amount')),
            }
            if (
              await plan.change(
                mode === 'payment'
                  ? { ...fields, kind: 'payment' }
                  : { ...fields, kind: 'move', from: input('from'), to: input('to'), purpose: input('purpose') },
              )
            )
              form.reset()
          }}
        >
          <label className="plan-field">
            Record
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="payment">Upcoming payment</option>
              <option value="move">Completed transfer</option>
            </select>
          </label>
          <label className="plan-field">
            Name
            <input name="label" required maxLength={90} placeholder="BBVA statement" />
          </label>
          <label className="plan-field">
            MXN
            <input name="amount" type="number" min=".01" step=".01" required />
          </label>
          <label className="plan-field">
            Date
            <input
              name="date"
              type="date"
              defaultValue={today}
              min={mode === 'payment' ? today : undefined}
              max={mode === 'move' ? today : undefined}
              required
            />
          </label>
          {mode === 'move' && (
            <>
              <label className="plan-field">
                From
                <input name="from" required maxLength={80} />
              </label>
              <label className="plan-field">
                To
                <input name="to" required maxLength={80} />
              </label>
              <label className="plan-field">
                Purpose
                <select name="purpose">
                  {['Transfer', 'Card payment', 'WEST', 'Savings', 'Investment', 'Debt principal'].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <p className="text-label text-fg-secondary sm:col-span-2">
            {mode === 'payment'
              ? 'Deducted from the cash outlook once. Exclude items already in the forecast.'
              : 'A record of money already moved. Balances stay at the amounts you confirmed. No expense or income is added.'}
          </p>
          <Button type="submit" disabled={!plan.ready}>
            {mode === 'payment' ? 'Schedule in plan' : 'Record transfer'}
          </Button>
        </form>
        <div className="mt-4">
          {records.map((e) => (
            <div className="plan-row" key={e.id}>
              <span>
                {e.label}
                <span className="block text-label text-fg-secondary">
                  {formatDateShort(e.date)} ·{' '}
                  {e.kind === 'move' ? e.from + ' → ' + e.to + ' · ' + e.purpose : 'Planned'}
                </span>
              </span>
              <span className="ml-auto" data-money>
                {formatMoney(e.amount)}
              </span>
              <Button variant="ghost" disabled={!plan.ready} onClick={() => plan.change(e, true)}>
                Remove
              </Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
