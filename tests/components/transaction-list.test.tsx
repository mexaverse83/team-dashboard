import { fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAGE_CHUNK, TransactionList } from '@/components/finance/transactions/transaction-list'
import * as methods from '@/lib/payment-methods'
import { SEED_TRANSACTIONS } from '../fixtures/seed-finance'

const rows = Array.from({ length: PAGE_CHUNK + 1 }, (_, i) => ({
  ...SEED_TRANSACTIONS[3], id: String(i), merchant: 'Shop ' + i, transaction_date: '2026-12-31', amount_mxn: 10,
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('TransactionList', () => {
  it('renders only new rows when extending a split day, and resets the window on filtering', () => {
    const method = vi.spyOn(methods, 'getPaymentMethod')
    const props = { transactions: rows, onEdit: vi.fn(), onDelete: vi.fn() }
    const { container, getByText, rerender } = render(<TransactionList {...props} resetKey="all" />)
    expect(container.querySelectorAll('li')).toHaveLength(PAGE_CHUNK)
    expect(container.querySelector('summary')).toHaveTextContent('$510')
    method.mockClear()
    fireEvent.click(getByText('Show more'))
    expect(container.querySelectorAll('li')).toHaveLength(rows.length)
    expect(method).toHaveBeenCalledTimes(1)
    rerender(<TransactionList {...props} resetKey="expenses" />)
    expect(container.querySelectorAll('li')).toHaveLength(PAGE_CHUNK)
  })

  it('reveals one delete at a time and deletes the correct transaction', () => {
    const onDelete = vi.fn()
    const { container } = render(<TransactionList transactions={rows.slice(0, 2)} resetKey="" onEdit={vi.fn()} onDelete={onDelete} />)
    const edit = container.querySelectorAll<HTMLButtonElement>('.transaction-edit')
    const swipe = (button: Element) => {
      fireEvent.touchStart(button, { touches: [{ clientX: 100, clientY: 0 }] })
      fireEvent.touchMove(button, { touches: [{ clientX: 20, clientY: 0 }] })
      fireEvent.touchEnd(button)
    }
    swipe(edit[0])
    const open = () => container.querySelectorAll('li > button[aria-hidden="false"]')
    expect(open()).toHaveLength(1)
    expect(open()[0].closest('li')).toContainElement(edit[0])
    swipe(edit[1])
    expect(open()).toHaveLength(1)
    fireEvent.click(open()[0])
    expect(onDelete).toHaveBeenCalledWith(rows[1])
    expect(open()).toHaveLength(0)
  })

  it('refreshes the year, same-id edits and event handlers', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 31, 12))
    const props = { transactions: [rows[0]], resetKey: '', onEdit: vi.fn(), onDelete: vi.fn() }
    const { getByRole, rerender } = render(<TransactionList {...props} />)
    expect(getByRole('button', { name: /Edit Shop 0/ })).toHaveAccessibleName(/Dec 31$/)
    vi.setSystemTime(new Date(2027, 0, 1, 12))
    rerender(<TransactionList {...props} />)
    expect(getByRole('button', { name: /Edit Shop 0/ })).toHaveAccessibleName(/Dec 31, 2026$/)
    const updated = { ...rows[0], merchant: 'Changed' }
    const onEdit = vi.fn()
    rerender(<TransactionList {...props} transactions={[updated]} onEdit={onEdit} />)
    fireEvent.click(getByRole('button', { name: /Edit Changed/ }))
    expect(onEdit).toHaveBeenCalledWith(updated)
    expect(props.onEdit).not.toHaveBeenCalled()
  })
})
