'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { diffDaysKey, isValidDateKey, mexicoCityToday } from '@/lib/dates'
import { formatMoney } from '@/lib/format'
import { getPaymentMethod } from '@/lib/payment-methods'
import type { ImportCandidate } from '@/lib/transaction-import'
import { usePlan } from '../planner/use-plan'

/** Transfers are confirmed independently of the purchase batch and survive its reversal. */
export function CardTransfers({ candidates, method }: { candidates: ImportCandidate[]; method: string }) {
  const plan = usePlan()
  const [from, setFrom] = useState('')
  const today = mexicoCityToday()
  const card = getPaymentMethod(method)?.label
  const payments = candidates.filter(
    (c) =>
      c.type === 'card payment' && c.amount > 0 && isValidDateKey(c.transaction_date) && c.transaction_date <= today,
  )
  if (!payments.length || !card || !['amex', 'bbva_infinite'].includes(method)) return null
  return (
    <details className="rounded-xl bg-surface-2 px-3">
      <summary className="cursor-pointer py-3 font-semibold">
        Match {payments.length} card payment{payments.length > 1 ? 's' : ''}
      </summary>
      <p className="mb-2 text-label">
        Record completed transfers separately. They stay in Plan if you undo the purchase import. Confirmed balances do
        not change.
      </p>
      {plan.query.error ? (
        <p className="pb-3 text-warning">Transfers unavailable. Review in Accounts later.</p>
      ) : (
        <>
          <label className="plan-field">
            Paid from
            <input
              list="payment-accounts"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              placeholder="Account nickname"
              maxLength={80}
            />
            <datalist id="payment-accounts">
              {plan.entries.map((e) => (e.kind === 'account' ? <option value={e.label} key={e.id} /> : null))}
            </datalist>
          </label>
          {payments.map((p, i) => {
            const date = p.transaction_date
            const match = plan.entries.find(
              (e) =>
                e.kind === 'move' &&
                e.purpose === 'Card payment' &&
                e.to === card &&
                e.amount === p.amount &&
                Math.abs(diffDaysKey(e.date, date)) <= 3,
            )
            return (
              <div className="plan-row" key={i}>
                <span>
                  {date}
                  <strong className="block" data-money>
                    {formatMoney(p.amount, { mode: 'precise' })}
                  </strong>
                </span>
                {match ? (
                  <span>Possible match · {match.date}</span>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={!plan.ready || !from.trim() || from.trim() === card}
                    onClick={() =>
                      plan.change({
                        id: crypto.randomUUID(),
                        kind: 'move',
                        from: from.trim(),
                        to: card,
                        label: card + ' payment',
                        purpose: 'Card payment',
                        date,
                        amount: p.amount,
                      })
                    }
                  >
                    Log transfer
                  </Button>
                )}
              </div>
            )
          })}
          {plan.message && (
            <p role="status" className="pb-2 text-xs">
              {plan.message}
            </p>
          )}
        </>
      )}
    </details>
  )
}
