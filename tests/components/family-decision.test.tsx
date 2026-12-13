import { householdBase } from '@/lib/family-decision'
import type { SummaryResponse } from '@/lib/summary/types'
import type { WestProjection } from '@/lib/server/west'
import { Apartment } from '@/components/finance/planner/apartment'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FamilyDecision } from '@/components/finance/planner/family-decision'

const responses = {
  summary: {
    cash_flow: {
      monthly_income: 200000,
      fixed_commitments: 75000,
      planned_spend: 109000,
      discretionary_available: 91000,
    },
    emergency_fund: { current: 320000, target: 390000, target_months: 6, monthly_essentials: 65000 },
    baby_plan: {
      remaining_scheduled: 72000,
      education: { tec_cost_max: 3200000, start_month: '2027-05', target_month: '2045-08', monthly_contribution: 7500 },
    },
  },
  'west-projection': {
    as_of: '2026-12-11',
    target: 9800000,
    current_status: { amount_paid: 1200000, investment_value: 5800000 },
    projected_at_delivery: { total_paid: 1500000 },
    schedule: {},
    delivery_date: '2027-12-11',
    months_to_delivery: 12,
    savings_plan: { furnishing_budget: 700000, assumptions: { clean_months_used: 3, baby_routine_monthly: 5500 } },
  },
  retirement: { records: [{ instrument_type: 'afore', current_balance: 900000 }] },
  planner: {
    revision: 8,
    entries: [{ id: 'old', kind: 'payment', date: '2026-12-20', label: 'Internet', amount: 1000 }],
  },
}
afterEach(() => vi.unstubAllGlobals())

function inputs() {
  const west = {
    ...responses['west-projection'],
    monthly_projection: Array.from({ length: 13 }, (_, i) => ({ paid: 1200000 + i * 25000 })),
  }
  return {
    base: householdBase(responses.summary as unknown as SummaryResponse, west as unknown as WestProjection, responses.retirement),
    west,
  }
}

it.each([Apartment, FamilyDecision])('retries one household request and does not refetch the three full reports', async Page => {
  let attempts = 0
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    if (url.endsWith('/decision-inputs')) return ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json(inputs())
    if (url.endsWith('/planner')) return Response.json(responses.planner)
    return new Response(null, { status: 503 })
  })
  render(<Page />)
  fireEvent.click(await screen.findByText('Retry'))
  expect(await screen.findByText(Page === Apartment ? 'Save October plan' : 'Try this split')).toBeInTheDocument()
  expect(attempts).toBe(2)
  expect(requests.some(url => /summary|west-projection|retirement/.test(url))).toBe(false)
})

describe('Family decisions', () => {
  it('keeps the preview local until saving, preserves other entries and shares only overrides', async () => {
    const writes: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (init.method === 'PUT') writes.push(JSON.parse(String(init.body)))
      const key = url.split('?')[0].split('/').pop()
      return Response.json(key === 'decision-inputs' ? inputs() : responses[key as keyof typeof responses])
    })
    render(<FamilyDecision />)
    fireEvent.click(await screen.findByText('Try this split'))
    expect(screen.getByText(/Compare a /)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Nominal annual rate %'), { target: { value: '9.8' } })
    expect(writes).toHaveLength(0)
    fireEvent.click(screen.getByText('Save for both of us'))
    await waitFor(() =>
      expect(writes).toEqual([
        {
          revision: 8,
          entries: [
            responses.planner.entries[0],
            expect.objectContaining({
              kind: 'family-decision',
              inputs: { furniture: 0, rate: 9.8, retirementBudget: expect.any(Number) },
            }),
          ],
        },
      ]),
    )
  })
  it('blocks a recommendation after a failed read', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    render(<FamilyDecision />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t verify')
    expect(screen.queryByText('Save for both of us')).not.toBeInTheDocument()
  })
})

describe('Apartment decisions', () => {
  function mockPayoff() {
    const writes: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const key = url.split('?')[0].split('/').pop()
      if (init.method === 'PUT' || init.method === 'POST') writes.push(JSON.parse(String(init.body)))
      if (key === 'decision-inputs') return Response.json(inputs())
      if (key === 'wolff-chat')
        return Response.json(
          init.method === 'POST'
            ? { message: { id: 'q' } }
            : {
                messages: [
                  { role: 'wolff', reply_to: 'other', content: 'Unrelated message' },
                  { role: 'wolff', reply_to: 'q', content: 'Review the bank offer.' },
                ],
              },
        )
      return Response.json(responses[key as keyof typeof responses])
    })
    return writes
  }
  it('keeps edits local, then saves only this scenario and preserves the other plan entries', async () => {
    const writes = mockPayoff()
    render(<Apartment />)
    expect(await screen.findByText('Plan to borrow', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('$8,375,000')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Closing, notary and taxes'), { target: { value: '20000' } })
    expect(writes).toHaveLength(0)
    expect(screen.getByText('Ask Mona to review')).toBeDisabled()
    fireEvent.click(screen.getByText('Save October plan'))
    await waitFor(() =>
      expect(writes).toEqual([
        {
          revision: 8,
          entries: [
            responses.planner.entries[0],
            expect.objectContaining({ kind: 'west-payoff', verified: false, inputs: { closing: 20000 } }),
          ],
        },
      ]),
    )
  })
  it('requests a review only on click and shows the reply to that question', async () => {
    const writes = mockPayoff()
    render(<Apartment />)
    const ask = await screen.findByText('Ask Mona to review')
    expect(writes).toHaveLength(0)
    fireEvent.click(ask)
    expect(await screen.findByText('Review the bank offer.')).toBeInTheDocument()
    expect(screen.queryByText('Unrelated message')).toBeNull()
    expect(writes).toEqual([{ asked_by: 'west-payoff-2027-10', content: expect.stringContaining('October 2027') }])
  })
})
