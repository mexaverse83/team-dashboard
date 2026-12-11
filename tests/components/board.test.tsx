import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DashboardWidgets } from '@/components/finance/command-center/board-widgets'
import { PaymentBoard } from '@/components/finance/planner/payment-board'
import { monthPayments } from '@/lib/payment-board'
import { THEME_STORAGE_KEY } from '@/lib/theme'
import { ThemeToggle } from '@/components/ui/theme-toggle'

afterEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-theme-pref')
})

describe('Board theme', () => {
  it('filters by owner, status and search, grouping without changing the outstanding total', () => {
    const today = '2026-12-11'
    const payments = monthPayments(today, [
      { name: 'Insurance', type: 'subscription', date: '2026-12-18', owner: 'laura', amount_mxn: -100 },
      { name: 'Heat', type: 'subscription', date: '2026-12-19', owner: 'BERNARDO', amount_mxn: -20 },
      { name: 'Salary', type: 'income', date: '2026-12-19', amount_mxn: 5000 },
      { name: 'TV', type: 'msi', date: '2026-12-17', source_id: 'tv', amount_mxn: -95 },
    ], [], [
      { type: 'expense', merchant: 'TV', transaction_date: '2026-12-05', installment_id: 'tv', amount_mxn: 95 },
    ], new Map())
    render(<PaymentBoard today={today} payments={payments} entries={[
      { id: 'a', kind: 'payment', amount: 450, label: 'Card', date: '2026-12-31' },
      { id: 'b', kind: 'payment', amount: 30, label: 'Old reminder', date: '2026-12-02' },
      { id: 'c', kind: 'payment', amount: 80, label: 'Next month', date: '2027-01-01' },
    ]} />)
    const total = () => document.querySelector('[aria-live] [data-money]')
    expect(total()).toHaveTextContent('$570')
    expect(screen.queryByText('Next month')).toBeNull()
    expect(screen.queryByText('Salary')).toBeNull()
    expect(screen.getByText('Insurance').closest('.payment-row')).toHaveTextContent('Due soon')
    expect(screen.getByText('Heat').closest('.payment-row')).toHaveTextContent('Scheduled')
    fireEvent.click(screen.getByRole('button', { name: 'By due date' }))
    expect(total()).toHaveTextContent('$570')
    const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    change('Payment owner', 'Laura')
    expect(total()).toHaveTextContent('$100')
    change('Payment owner', '')
    change('Payment status', 'Paid')
    expect(total()).toHaveTextContent('$95')
    change('Payment status', 'Review')
    expect(total()).toHaveTextContent('$30')
    change('Payment status', 'Unpaid')
    change('Search payments', 'carD')
    expect(total()).toHaveTextContent('$450')
    change('Search payments', 'salary')
    expect(screen.getByText(/No payments match/)).toBeInTheDocument()
  })

  it('saves widget visibility and order locally and restores the original layout outside Board', () => {
    const app = <><ThemeToggle /><DashboardWidgets mona="A" plans="B" budgets="C" activity="D" schedule="E" /></>
    const view = render(app)
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }))
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('board')
    expect(document.documentElement.dataset.themePref).toBe('board')
    const group = screen.getByRole('region', { name: 'Dashboard widgets' })
    fireEvent.click(within(group).getByText('Customize'))
    fireEvent.click(screen.getByRole('button', { name: 'Move Mona’s take down' }))
    fireEvent.click(screen.getByLabelText('Recent activity'))
    view.unmount()
    render(app)
    expect(screen.queryByText('D')).toBeNull()
    expect(screen.getByText('B').nextElementSibling).toHaveTextContent('A')
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(screen.getByText('D')).toBeInTheDocument()
    expect(screen.queryByText('Customize')).toBeNull()
  })
})
