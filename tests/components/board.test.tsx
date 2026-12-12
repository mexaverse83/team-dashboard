import { afterEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DashboardWidgets } from '@/components/finance/command-center/board-widgets'
import { PaymentBoard } from '@/components/finance/planner/payment-board'
import { monthPayments } from '@/lib/payment-board'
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

  const widgets = {
    apartment: 'Apartment', spending: 'Spent', mona: 'Advice', activity: 'Purchases',
    west: 'Delivery', baby: 'Family', budgets: 'Budgets', schedule: 'Schedule', weekly: 'Weekly',
  }
  const board = (open = true) => <DashboardWidgets widgets={widgets} open={open} onClose={() => {}} />
  const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-widget]'), el => el.dataset.widget)
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  it('preserves widget visibility, size and order across reloads and appearances', () => {
    const view = render(board())
    click('Move WEST apartment down')
    click('Hide Recent activity')
    click('Add Weekly budget')
    click('Make Household spending full width')
    view.unmount()
    render(<><ThemeToggle />{board(false)}</>)
    for (const name of ['Monday Light', 'Monday Dark', 'System']) {
      fireEvent.click(screen.getByRole('radio', { name }))
      expect(order().slice(0, 2)).toEqual(['spending', 'apartment'])
      expect(order().at(-1)).toBe('weekly')
      expect(screen.queryByText('Purchases')).toBeNull()
      expect(document.querySelector('[data-widget="spending"]')).toHaveClass('lg:col-span-2')
    }
  })

  it('migrates the five original widgets, including hidden family cards', () => {
    localStorage.setItem('mona:board-widgets', JSON.stringify({
      order: ['schedule', 'plans', 'budgets', 'mona', 'activity'], hidden: ['plans', 'activity'],
    }))
    render(board())
    expect(order()).toEqual(['apartment', 'spending', 'schedule', 'budgets', 'mona'])
    click('Add Baby plan')
    expect(order().at(-1)).toBe('baby')
    expect(order()).not.toContain('west')
    click('Reset layout')
    expect(order()).toEqual(['apartment', 'spending', 'mona', 'activity', 'budgets', 'schedule', 'west', 'baby'])
  })

  it('keeps unavailable widgets in place while others move and offers recovery after hiding everything', () => {
    localStorage.setItem('mona:board-widgets', JSON.stringify({ version: 2, order: ['apartment', 'education', 'activity'], wide: [] }))
    const view = render(board())
    click('Move Recent activity up')
    expect(JSON.parse(localStorage.getItem('mona:board-widgets')!).order).toEqual(['activity', 'education', 'apartment'])
    click('Hide Recent activity')
    click('Hide WEST apartment')
    expect(screen.getByText(/Choose Customize/)).toBeVisible()
    view.rerender(<DashboardWidgets widgets={{ ...widgets, education: 'School' }} open onClose={() => {}} />)
    expect(order()).toEqual(['education'])
  })
})
