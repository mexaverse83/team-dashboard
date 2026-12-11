'use client'

import Link from 'next/link'
import { useState } from 'react'
import { CalendarDays, ChevronDown, PanelsTopLeft, Plus, Search } from 'lucide-react'
import { CategoryIcon } from '@/components/ui/category-icon'
import { OwnerAvatar } from '@/components/ui/owner-avatar'
import { MoneyText } from '@/components/ui/money-text'
import { formatDateShort, formatWeekdayShort } from '@/lib/format'
import type { PlanEntry } from '@/lib/household-plan'
import { OWNERS } from '@/lib/owners'
import { paymentView, type Payment } from '@/lib/payment-board'

const statuses = ['Unpaid', 'Overdue', 'Due soon', 'Scheduled', 'Paid', 'Review']

export function PaymentBoard({ payments, entries, today }: {
  payments: Payment[]
  entries: PlanEntry[]
  today: string
}) {
  const [group, setGroup] = useState<'category' | 'date'>('category')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [owner, setOwner] = useState('')
  const { groups, outstanding, paid, review } = paymentView(payments, entries, today, { group, search, status, owner })
  const amount = status === 'Paid' ? paid : status === 'Review' ? review : outstanding

  return (
    <section aria-label="Monthly payments" className="payment-board">
      <div className="flex items-center justify-between">
        <div className="board-grouping flex gap-2">
          <button type="button" aria-pressed={group === 'category'} onClick={() => setGroup('category')}>
            <PanelsTopLeft aria-hidden="true" />By category
          </button>
          <button type="button" aria-pressed={group === 'date'} onClick={() => setGroup('date')}>
            <CalendarDays aria-hidden="true" />By due date
          </button>
        </div>
        <Link href="/finance/plan?view=accounts#schedule" className="board-add flex min-h-11 min-w-11 items-center justify-center gap-1 text-sm font-semibold text-primary" aria-label="Schedule payment" title="Schedule payment">
          <Plus className="size-4" aria-hidden="true" /><span>Schedule payment</span>
        </Link>
      </div>
      <div className="board-filters">
        <select aria-label="Payment status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {statuses.map(value => <option key={value}>{value}</option>)}
        </select>
        <select aria-label="Payment owner" value={owner} onChange={e => setOwner(e.target.value)}>
          <option value="">Everyone</option>
          {OWNERS.map(name => <option key={name}>{name}</option>)}
          <option value="shared">Shared</option>
        </select>
        <label className="relative">
          <Search className="absolute left-3 top-3.5 size-4 text-fg-secondary" aria-hidden="true" />
          <input aria-label="Search payments" type="search" placeholder="Search payments" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <p className="flex flex-wrap items-baseline gap-2 text-sm text-fg-secondary" aria-live="polite">
          {status === 'Paid' ? 'Paid' : status === 'Review' ? 'To review' : 'Left to pay'}
          <MoneyText value={amount} className="text-xl font-semibold text-fg" />
        </p>
      </div>
      {!groups.size && <p className="py-10 text-center text-sm text-fg-secondary">
        {search || owner || status ? 'No payments match these filters.' : 'No scheduled or recorded bills this month.'}
      </p>}
      <div className="board-groups" key={JSON.stringify([search, owner, status])}>
        {Array.from(groups, ([key, items]) => (
          <details open key={group + key}>
            <summary><ChevronDown aria-hidden="true" />{group === 'date' ? formatWeekdayShort(key) : key}
              <span>{items.length} {items.length === 1 ? 'item' : 'items'}</span>
            </summary>
            <div className="board-table">
              <div className="payment-row board-head" aria-hidden="true">
                <span>Payment</span><span>Owner</span><span>Status</span><span>Date</span><span>Amount</span>
              </div>
              {items.map((row, index) => (
                <div key={row.name + row.date + index} className="payment-row">
                  <span><CategoryIcon name={row.category} itemName={row.name} size={26} />
                    <span>{row.name}{group === 'date' && <small className="block text-fg-secondary">{row.category}</small>}</span>
                  </span>
                  <span><OwnerAvatar owner={row.owner} size={25} /></span>
                  <span className="board-status" data-status={row.status}>{row.status}</span>
                  <span>{formatDateShort(row.date)}</span>
                  <MoneyText value={row.amount} />
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
      <p className="mt-3 text-label text-fg-secondary">
        Due soon covers today and the next 7 days. Paid means recorded in Mona. Overdue bills have no matching entry.
        {review > 0 && ' Past manual reminders need review and are excluded from the unpaid total.'}
      </p>
    </section>
  )
}
