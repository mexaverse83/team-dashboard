import { dispatchFinanceEvent, FINANCE_EVENTS } from '@/lib/finance-events'

export async function recordPayment(request: {
  action: 'debt' | 'create' | 'post' | 'remove'
  id: string
  [key: string]: unknown
}) {
  try {
    const res = await fetch('/api/finance/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (res.status === 400) return 'Check the amounts, dates and payment details.'
    if (res.status === 409) return 'The record changed. Refresh and check the latest payments.'
    if (res.ok && (await res.json()).ok) {
      dispatchFinanceEvent(FINANCE_EVENTS.dataChanged, {
        source: request.action === 'debt' ? 'finance_debts' : 'finance_installments',
      })
      return null
    }
  } catch {
    /* The request may have committed before connectivity was lost. */
  }
  return 'Could not confirm the change. Refresh and check your history before retrying.'
}
