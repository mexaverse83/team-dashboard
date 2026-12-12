import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { HouseholdSpendingCard, MonthProjectionCard } from '@/components/finance/month-projection-card'
import { resolveWestPlan, type HomeWestPlan } from '@/components/finance/command-center/west-plan'

const projection = {
  expected_income: 208800,
  income_received: 208800,
  income_still_scheduled: 0,
  spent_so_far: 116466,
  projected_spend: 125264,
  projected_savings: 83536,
  method: 'pace',
}

const plan: HomeWestPlan = {
  month_target: 152583,
  capacity_target: 118129,
  purchase_gap: 1442447,
  furnishing_budget: 1000000,
  months_to_delivery: 14,
  funded_pct: 87,
  cumulative_vs_capacity_since_jan: null,
  source: 'projection',
}

const props = {
  projection,
  westPlan: plan,
  monthLabel: 'October',
  spent: projection.spent_so_far,
  variable: { budget: 8000, spent: 7000, left: 1000, days_left: 4, through_label: 'Sat Oct 31', status: 'tight' as const },
}

describe('MonthProjectionCard', () => {
  it('compares expected savings with this month’s capacity, keeping full funding in the explanation', () => {
    render(<MonthProjectionCard {...props} />)
    expect(screen.getByRole('heading', { name: 'WEST apartment · October' })).toBeVisible()
    expect(screen.getByText('Expected household savings')).toBeVisible()
    expect(screen.getByText('$83,536')).toHaveAttribute('data-money')
    expect(screen.getByText('$34,593').closest('p')).toHaveTextContent('$34,593 below the $118,129 monthly plan.')
    const bar = screen.getByRole('progressbar', { name: 'Projected savings vs the WEST plan' })
    expect(bar).toHaveAttribute('aria-valuemax', '118129')
    expect(bar.firstElementChild).toHaveClass('bg-warning')
    expect(screen.getByText('$152,583')).not.toBeVisible()
    fireEvent.click(screen.getByText('How the forecast works'))
    expect(screen.getByText('$152,583')).toBeVisible()
    expect(screen.getByText('$208,800').closest('p')).toHaveTextContent('minus estimated expenses of $125,264')
    expect(screen.getByText('$152,583')).toHaveAttribute('data-money')
  })

  it('distinguishes a monthly surplus from full funding and handles the exact target', () => {
    const view = render(<MonthProjectionCard {...props} projection={{ ...projection, projected_savings: 120000 }} />)
    expect(screen.getByRole('progressbar').firstElementChild).toHaveClass('bg-positive')
    expect(screen.getByText('$1,871').closest('p')).toHaveTextContent('above the $118,129 monthly plan. The full purchase and furnishing goal is higher.')
    view.rerender(<MonthProjectionCard {...props} projection={{ ...projection, projected_savings: plan.capacity_target }} />)
    expect(screen.getByText(/Right on/)).toHaveTextContent('Right on the $118,129 monthly plan')
    expect(screen.queryByText('$0')).toBeNull()
  })

  it('shows a deficit and the full gap, never a negative amount left to spend', () => {
    render(<>
      <MonthProjectionCard {...props} projection={{ ...projection, projected_savings: -3000 }} />
      <HouseholdSpendingCard {...props} variable={{ ...props.variable, spent: 8200, left: -200, status: 'over' }} />
    </>)
    expect(screen.getByText('Expected shortfall after expenses')).toBeVisible()
    expect(screen.getByText('$121,129').closest('p')).toHaveTextContent('below the $118,129 monthly plan')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByRole('link', { name: /Over everyday budget/ })).toHaveTextContent('$200')
  })

  it('never invents a target or savings figure when data is missing', () => {
    const view = render(<MonthProjectionCard {...props} westPlan={undefined} />)
    expect(screen.getByLabelText('Loading WEST plan')).toBeInTheDocument()
    view.rerender(<MonthProjectionCard {...props} westPlan={null} />)
    expect(screen.getByText(/Apartment target unavailable/)).toBeVisible()
    expect(screen.queryByRole('progressbar')).toBeNull()
    view.rerender(<><MonthProjectionCard {...props} projection={null} /><HouseholdSpendingCard {...props} variable={undefined} /></>)
    expect(screen.getByText(/savings forecast is unavailable/)).toBeVisible()
    expect(screen.getByText('$116,466')).toBeVisible()
    expect(screen.queryByText('$0')).toBeNull()
  })

  it('shows household spending by owner and monthly budget separately, with a draft for Mona', () => {
    render(<><MonthProjectionCard {...props} /><HouseholdSpendingCard {...props} ownerSpend={{ bernardo: 73500, Laura: 43000 }} /></>)
    const owners = screen.getByLabelText('Spent this month by owner')
    expect(within(owners).getByText(/Bernardo/)).toHaveTextContent('Bernardo $73,500')
    expect(within(owners).getByText(/Laura/)).toHaveTextContent('Laura $43,000')
    expect(screen.getByRole('link', { name: /Spent so far/ })).toHaveAttribute('href', '/finance/transactions')
    expect(screen.getByText('$116,466')).toHaveAttribute('data-money')
    expect(screen.getByRole('link', { name: /Everyday budget left/ })).toHaveTextContent('$1,000')
    const link = screen.getByRole('link', { name: /Ask Mona what to change/ })
    const url = new URL(link.getAttribute('href')!, 'http://localhost')
    expect(url.pathname).toBe('/finance/ask')
    expect(url.searchParams.get('prompt')).toContain('WEST apartment')
    expect(url.searchParams.get('prompt')).not.toContain('$')
  })
})

describe('resolveWestPlan', () => {
  const projectionPayload = {
    target: 11204000,
    months_to_delivery: 14,
    projected_at_delivery: { total_projected: 9761553 },
    savings_plan: { purchase_gap: 1442447, furnishing_budget: 1000000, months: [{ month: '2026-10', capacity: 118129, target: 152583 }] },
  }

  it('prefers summary.west_plan when present', () => {
    const fromSummary = resolveWestPlan({ month_target: 1, capacity_target: 2, projected_savings: 0, pct_of_capacity: 0, pct_of_target: 0, purchase_gap: 3, furnishing_budget: 4, cumulative_vs_capacity_since_jan: -5, months_to_delivery: 6, funded_pct: 7 }, projectionPayload, '2026-10')
    expect(fromSummary).toMatchObject({ capacity_target: 2, cumulative_vs_capacity_since_jan: -5, source: 'summary' })
  })

  it('falls back to the WEST projection for the month', () => {
    expect(resolveWestPlan(undefined, projectionPayload, '2026-10')).toMatchObject({ capacity_target: 118129, month_target: 152583, funded_pct: 87, months_to_delivery: 14, source: 'projection' })
    expect(resolveWestPlan(undefined, projectionPayload, '2026-12')).toBeNull()
  })
})
