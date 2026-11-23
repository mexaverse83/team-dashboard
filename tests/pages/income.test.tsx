/**
 * Income page (/finance/income): USD rows, start/end dates and totals.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IncomeClient } from '@/components/finance/income-client'

vi.setConfig({ testTimeout: 20000 })

vi.mock('@/components/ui/modal', () => ({
  Modal: ({ children, open, title }: { children: React.ReactNode; open: boolean; title: string }) => open ? <div data-testid="modal"><h2>{title}</h2>{children}</div> : null,
}))

const ROWS = [
  { id: 'mxn', name: 'Nexaminds Salary', amount: 120000, owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, notes: null, start_date: null, end_date: '2026-11-30', currency: 'MXN', monthly_mxn: 120000 },
  { id: 'usd', name: 'Nexaminds Salary (USD)', amount: 7500, owner: 'bernardo', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, notes: null, start_date: '2026-12-01', end_date: null, currency: 'USD', monthly_mxn: 138300 },
  { id: 'laura', name: 'Laura Salary', amount: 74800, owner: 'laura', category: 'salary', recurrence: 'monthly', day_of_month: 1, active: true, notes: null, start_date: null, end_date: null, currency: 'MXN', monthly_mxn: 74800 },
  { id: 'free', name: 'Freelance', amount: 21600, owner: 'bernardo', category: 'freelance', recurrence: 'monthly', day_of_month: 1, active: true, notes: null, start_date: '2026-09-01', end_date: null, currency: 'MXN', monthly_mxn: 21600 },
]

let fetchMock: ReturnType<typeof vi.fn>
function setup(body: Record<string, unknown> = { data: ROWS, usd_mxn: { rate: 18.44, source: 'yahoo' }, migration_pending: false }) {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({
    ok: true,
    json: async () => (init?.method && init.method !== 'GET' ? { data: {} } : body),
  }))
  vi.stubGlobal('fetch', fetchMock)
}
const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)) }
const row = (name: string) => screen.getByText(name, { selector: 'span' }).closest('div.grid') as HTMLElement

beforeEach(() => setup())
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Income page with a USD salary', () => {
  it('in November: the 120k counts, the USD row shows US$ ≈ MXN and stays out of totals', async () => {
    at('2026-11-23T18:00:00Z')
    render(<IncomeClient />)
    await waitFor(() => expect(screen.getByText('Nexaminds Salary (USD)')).toBeInTheDocument())
    const usd = row('Nexaminds Salary (USD)')
    expect(within(usd).getByText('US$7,500')).toBeInTheDocument()
    expect(usd.textContent).toContain('≈ $138,300/mo')
    expect(within(usd).getByText(/^Starts/)).toBeInTheDocument()
    expect(within(row('Nexaminds Salary')).getByText(/^Ends/)).toBeInTheDocument()
    // 120,000 + 74,800 + 21,600: nothing from December.
    expect(screen.getByText('Total active monthly income').parentElement?.textContent).toContain('216,400')
  })

  it('in December: the MXN row shows Ended and the USD salary counts at the live rate', async () => {
    at('2026-12-05T18:00:00Z')
    render(<IncomeClient />)
    await waitFor(() => expect(screen.getByText('Nexaminds Salary (USD)')).toBeInTheDocument())
    expect(within(row('Nexaminds Salary')).getByText(/^Ended/)).toBeInTheDocument()
    expect(screen.getByText('Total active monthly income').parentElement?.textContent).toContain('234,700')
  })

  it('the form has a currency picker and an Ends on field, and sends both', async () => {
    at('2026-11-23T18:00:00Z')
    render(<IncomeClient />)
    await waitFor(() => expect(screen.getByText('Laura Salary')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Add source/ }))
    const modal = screen.getByTestId('modal')
    fireEvent.change(within(modal).getByLabelText('Name'), { target: { value: 'Nexaminds Salary (USD)' } })
    fireEvent.click(within(modal).getByRole('radio', { name: 'USD' }))
    expect(within(modal).getByLabelText('Amount (USD)')).toBeInTheDocument()
    fireEvent.change(within(modal).getByLabelText('Amount (USD)'), { target: { value: '7500' } })
    fireEvent.change(within(modal).getByLabelText(/Starts on/), { target: { value: '2026-12-01' } })
    expect(within(modal).getByLabelText(/Ends on/)).toBeInTheDocument()
    fireEvent.click(within(modal).getByRole('button', { name: 'Add source' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === 'POST')!
    expect(JSON.parse(init.body)).toMatchObject({ name: 'Nexaminds Salary (USD)', amount: 7500, currency: 'USD', start_date: '2026-12-01', end_date: null })
  })

  it('refuses an end date before the start date without saving', async () => {
    at('2026-11-23T18:00:00Z')
    render(<IncomeClient />)
    await waitFor(() => expect(screen.getByText('Laura Salary')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Add source/ }))
    const modal = screen.getByTestId('modal')
    fireEvent.change(within(modal).getByLabelText('Name'), { target: { value: 'X' } })
    fireEvent.change(within(modal).getByLabelText('Amount (MXN)'), { target: { value: '100' } })
    fireEvent.change(within(modal).getByLabelText(/Starts on/), { target: { value: '2026-12-01' } })
    const end = within(modal).getByLabelText(/Ends on/) as HTMLInputElement
    fireEvent.change(end, { target: { value: '2026-11-30' } })
    // The browser's own check (min = start date) blocks the button…
    expect(end.min).toBe('2026-12-01')
    // …and a direct submit still hits the page's guard, shown inside the form.
    fireEvent.submit(end.closest('form')!)
    await waitFor(() => expect(within(modal).getByText(/end date must be on or after/)).toBeInTheDocument())
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  it('shows the API error (409 database update pending) instead of failing silently', async () => {
    at('2026-11-23T18:00:00Z')
    render(<IncomeClient />)
    await waitFor(() => expect(screen.getByText('Laura Salary')).toBeInTheDocument())
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === 'PUT'
      ? { ok: false, json: async () => ({ error: 'Database update pending: currency and end dates on recurring income need supabase-2026-11-recurring-income-currency.sql applied first.' }) }
      : { ok: true, json: async () => ({ data: ROWS, usd_mxn: { rate: 18.44, source: 'yahoo' } }) })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Nexaminds Salary' }))
    fireEvent.click(within(screen.getByTestId('modal')).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.getByText(/Database update pending/)).toBeInTheDocument())
  })
})
