import { addDaysKey } from '@/lib/dates'
import { occurrencesBetween } from '@/lib/recurring-dates'
import { txAmount, type TxRow } from '@/lib/summary/history'
import { ownersEqual } from '@/lib/owners'
import type { PlanEntry } from '@/lib/household-plan'

export interface Payment {
  name: string
  category: string
  date: string
  amount: number
  owner?: string | null
  status: 'Paid' | 'Due soon' | 'Scheduled' | 'Overdue' | 'Review'
}

type Scheduled = {
  date: string
  name: string
  amount_mxn: number
  type: string
  owner?: string | null
  category_id?: string | null
  source_id?: string
}
type Recurring = {
  id: string
  next_due_date?: string | null
  frequency: string
  name: string
  amount: number
  owner?: string | null
  category_id?: string | null
}
export type PaymentTransaction = TxRow & { recurring_id?: string | null; installment_id?: string | null }

function statusFor(date: string, today: string) {
  return date <= addDaysKey(today, 7) ? 'Due soon' : 'Scheduled'
}

/** A read-only projection. Never add posted or past-due rows to the cash forecast. */
export function monthPayments(today: string, events: Scheduled[], recurring: Recurring[], transactions: PaymentTransaction[], categories: Map<string, string>) {
  const month = today.slice(0, 7)
  const payments: Payment[] = []
  const posted = new Set<string>()
  const category = (id: string | null | undefined, fallback: string) => (id && categories.get(id)) || fallback
  const bills = new Map(recurring.map(bill => [bill.id, bill]))
  for (const tx of transactions) {
    const date = tx.transaction_date
    if (tx.type !== 'expense' || date > today || !date.startsWith(month) || (!tx.recurring_id && !tx.installment_id)) continue
    // The processor identifies bills by their due date and MSI by monthly period.
    if (tx.recurring_id) posted.add('subscription:' + tx.recurring_id + ':' + date)
    if (tx.installment_id) posted.add('msi:' + tx.installment_id + ':' + month)
    const bill = tx.recurring_id ? bills.get(tx.recurring_id) : undefined
    payments.push({
      date, name: bill?.name || tx.merchant || 'Recurring expense', amount: Math.abs(txAmount(tx)),
      category: category(tx.category_id ?? bill?.category_id, tx.installment_id ? 'Installments' : 'Household bills'),
      owner: tx.owner ?? bill?.owner, status: 'Paid',
    })
  }
  for (const bill of recurring) {
    if (!bill.next_due_date || bill.next_due_date >= today) continue
    for (const date of occurrencesBetween(bill.next_due_date, bill.frequency, month + '-01', addDaysKey(today, -1))) {
      if (posted.has('subscription:' + bill.id + ':' + date)) continue
      payments.push({
        date, name: bill.name, amount: Math.abs(bill.amount), owner: bill.owner,
        category: category(bill.category_id, 'Household bills'), status: 'Overdue',
      })
    }
  }
  for (const event of events) {
    if (event.amount_mxn >= 0 || event.date < today || !event.date.startsWith(month)) continue
    const period = event.type === 'msi' ? month : event.date
    if (posted.has(event.type + ':' + event.source_id + ':' + period)) continue
    const fallback = event.type === 'subscription' ? 'Household bills'
      : event.type === 'msi' ? 'Installments' : event.type === 'debt' ? 'Debt' : 'Planned payments'
    payments.push({
      date: event.date, name: event.name, amount: -event.amount_mxn,
      category: category(event.category_id, fallback), owner: event.owner, status: statusFor(event.date, today),
    })
  }
  return payments
}

export function paymentView(payments: Payment[], entries: PlanEntry[], today: string, filter: {
  status: string; owner: string; search: string; group: 'category' | 'date'
}) {
  const rows = payments.slice()
  for (const entry of entries) {
    if (entry.kind !== 'payment' || !entry.date.startsWith(today.slice(0, 7))) continue
    // A manual reminder has no receipt link. A past date alone proves neither payment nor arrears.
    rows.push({ name: entry.label, amount: entry.amount, date: entry.date, category: 'Manual payments',
      status: entry.date < today ? 'Review' : statusFor(entry.date, today) })
  }
  const search = filter.search.trim().toLowerCase()
  const groups = new Map<string, Payment[]>()
  let outstanding = 0
  let paid = 0
  let review = 0
  for (const row of rows.sort((a, b) => a.date.localeCompare(b.date))) {
    const owner = !row.owner || ownersEqual(row.owner, 'joint') ? 'shared' : row.owner
    if (filter.owner && !ownersEqual(owner, filter.owner)) continue
    if (filter.status === 'Unpaid') {
      if (row.status === 'Paid' || row.status === 'Review') continue
    } else if (filter.status && row.status !== filter.status) continue
    if (search && !(row.name + ' ' + row.category).toLowerCase().includes(search)) continue
    const key = row[filter.group]
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
    if (row.status === 'Paid') paid += row.amount
    else if (row.status === 'Review') review += row.amount
    else outstanding += row.amount
  }
  return { groups, outstanding, paid, review }
}
