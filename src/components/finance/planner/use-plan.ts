'use client'

import { useState } from 'react'
import type { DecisionSnapshot } from '@/lib/family-decision'
import { useFinanceData } from '@/hooks/use-finance-data'
import { dispatchFinanceEvent, FINANCE_EVENTS } from '@/lib/finance-events'
import { validEntry, type PlanEntry, type PlanState } from '@/lib/household-plan'

export function readFinance<T>(path: string) {
  return async (signal: AbortSignal) => {
    const res = await fetch('/api/finance/' + path, { signal, cache: 'no-store' })
    if (!res.ok) throw new Error('Unable to load ' + path)
    return (await res.json()) as T
  }
}

export function useDecisionInputs() {
  return useFinanceData('planner:decision-inputs', readFinance<DecisionSnapshot>('planner/decision-inputs'))
}

export function usePlan() {
  const q = useFinanceData('household-plan', readFinance<PlanState>('planner'))
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const entries = q.data?.entries ?? []
  const ready = !!q.data?.entries && !q.error && !saving && !q.refreshing
  async function change(entry: PlanEntry, remove = false) {
    if (!ready || !q.data) return false
    if (!validEntry(entry)) {
      setMessage('Check the name, amounts and dates.')
      return false
    }
    const next = entries.filter((e) => e.id !== entry.id)
    if (!remove) next.push(entry)
    setSaving(true)
    try {
      const res = await fetch('/api/finance/planner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: q.data.revision, entries: next }),
      })
      if (res.status === 409) {
        await q.refresh()
        setMessage('The household plan changed. Check the latest entries before trying again.')
        return false
      }
      if (!res.ok) throw new Error()
      setMessage(remove ? 'Removed from the plan.' : 'Saved to the shared plan.')
      dispatchFinanceEvent(FINANCE_EVENTS.dataChanged, { source: 'finance_household_plan' })
      return true
    } catch {
      setMessage('Could not confirm the change. Refresh and check the plan.')
      return false
    } finally {
      setSaving(false)
    }
  }
  return { entries, ready, change, saving, message, query: q }
}
export type Planner = ReturnType<typeof usePlan>
