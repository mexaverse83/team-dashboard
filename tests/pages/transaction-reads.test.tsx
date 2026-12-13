import { act, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TransactionsClient from '@/components/finance/transactions-client'
import { loadQuickAddData, peekQuickAddData, primeQuickAddData, resetQuickAddDataForTests } from '@/components/finance/quick-add/quick-add-data'
import { useTransactionForm } from '@/components/finance/quick-add/use-transaction-form'
import { mexicoCityToday } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import { SEED_CATEGORIES, SEED_TRANSACTIONS } from '../fixtures/seed-finance'

// Isolate the page's read path, excluding DOM cost for the individual rows.
vi.mock('@/components/finance/transactions/transaction-list', () => ({ TransactionList: () => null }))

afterEach(() => {
  resetQuickAddDataForTests()
  vi.unstubAllGlobals()
  vi.mocked(supabase.from).mockReset()
})

describe('transaction page reads', () => {
  function mockLedger(fail = false) {
    const rules = [{ id: 'test' }]
    const request = vi.fn(async () => ({ ok: true, json: async () => ({ rules }) }))
    vi.stubGlobal('fetch', request)
    const today = mexicoCityToday()
    const rows = Array.from({ length: 1200 }, (_, i) => ({ ...SEED_TRANSACTIONS[3], id: String(i), transaction_date: today }))
    rows[250].merchant = 'Outside preview'
    const reads: string[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.mocked(supabase.from).mockImplementation(((table: string) => ({
      select(columns: string) {
        let range = [0, 999]
        return {
          order() { return this },
          gte() { return this },
          range(first: number, last: number) { range = [first, last]; return this },
          async then(done: (result: unknown) => void) {
            if (table === 'finance_categories') {
              reads.push('categories')
              return done({ data: SEED_CATEGORIES, error: null })
            }
            const [from, to] = range
            reads.push((columns === '*' ? 'ledger' : 'quick-add') + ' ' + from + '-' + to)
            if (to === 999 && columns === '*') {
              await gate
              if (fail) return done({ data: null, error: { message: 'Ledger unavailable' } })
            }
            return done({ data: rows.slice(from, to + 1), error: null })
          },
        }
      },
    })) as unknown as typeof supabase.from)
    return { rules, rows, reads, request, release, today }
  }

  it('shares categories and primes quick-add from the ledger while keeping the preview usable', async () => {
    const { rules, rows, reads, request, release } = mockLedger()
    const { getByRole } = render(<TransactionsClient />)
    await act(async () => {})
    expect(getByRole('button', { name: 'Import transactions' })).toBeDisabled()
    await act(async () => { release() })
    expect(getByRole('button', { name: 'Import transactions' })).toBeEnabled()
    expect(peekQuickAddData()?.history).toHaveLength(rows.length)
    expect(peekQuickAddData()?.rules).toEqual(rules)
    expect(request).toHaveBeenCalledTimes(1)
    expect(reads.sort()).toEqual(['categories', 'ledger 0-199', 'ledger 0-999', 'ledger 1000-1999'])
    await act(async () => { window.dispatchEvent(new CustomEvent('finance:data-changed')) })
    expect(reads.filter(r => r === 'categories')).toHaveLength(2)
    expect(reads.filter(r => r === 'ledger 0-999')).toHaveLength(2)
  })

  it.each(['pending', 'failed'])('finds a duplicate outside the preview while the full ledger is %s', async status => {
    const { rows, today, release } = mockLedger(status === 'failed')
    const { getByRole } = render(<TransactionsClient />)
    await act(async () => {})
    if (status === 'failed') {
      await act(async () => { release() })
      expect(getByRole('alert')).toHaveTextContent('Could not refresh')
    }
    expect(getByRole('button', { name: 'Import transactions' })).toBeDisabled()
    const data = await loadQuickAddData()
    const request = { merchant: 'Outside preview', date: today, amount: rows[250].amount_mxn }
    const { result } = renderHook(() => useTransactionForm({ data, request, defaultOwner: 'Laura' }))
    expect(result.current.possibleDuplicates.map(match => match.id)).toEqual(['250'])
    await act(async () => { release() })
  })

  it('retains the full ledger when a fallback history request completes later', async () => {
    const { rows } = mockLedger()
    const pending = loadQuickAddData()
    const complete = [...rows, { ...rows[0], id: 'older-than-200-days', transaction_date: '2020-01-01' }]
    primeQuickAddData({ categories: SEED_CATEGORIES, history: complete })
    expect((await pending).history).toBe(complete)
    expect(peekQuickAddData()?.history).toBe(complete)
  })

  it('retries a failed category preview and shares pending rules when quick-add opens', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const request = vi.fn(async () => {
      await gate
      return { ok: true, json: async () => ({ rules: [{ id: 'rule' }] }) }
    })
    vi.stubGlobal('fetch', request)
    let attempts = 0
    vi.mocked(supabase.from).mockImplementation(((table: string) => ({
      select() {
        return {
          order() { return this },
          range() { return this },
          then(done: (result: unknown) => void) {
            if (table !== 'finance_categories') return done({ data: [], error: null })
            return done(++attempts === 1 ? { error: { message: 'Retry' } } : { data: SEED_CATEGORIES, error: null })
          },
        }
      },
    })) as unknown as typeof supabase.from)
    const { getByRole } = render(<TransactionsClient />)
    await act(async () => {})
    expect(getByRole('button', { name: 'Import transactions' })).toBeEnabled()
    expect(attempts).toBe(2)
    const data = loadQuickAddData()
    await act(async () => { release() })
    expect((await data).rules).toEqual([{ id: 'rule' }])
    expect(request).toHaveBeenCalledTimes(1)
  })
})
