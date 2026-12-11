// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { GET, PUT } from '@/app/api/finance/planner/route'
import { POST } from '@/app/api/finance/payments/route'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), client: vi.fn(), rpc: vi.fn(), query: vi.fn() }))
vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: mocks.auth }))
vi.mock('@/lib/supabase-admin', () => ({
  getAdminClient: mocks.client,
  ConfigError: class extends Error {},
  configErrorResponse: vi.fn(),
}))
const entry = { kind: 'review', id: '1', date: '2026-12-10', label: 'Check rent', owner: 'Laura', done: false }
const request = (body?: unknown, method = 'PUT') =>
  new NextRequest('http://localhost/api/finance/planner', { method, body: JSON.stringify(body) })
const table = {
  eq: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  maybeSingle: mocks.query,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.mockResolvedValue({ ok: true, method: 'user' })
  mocks.client.mockReturnValue({ from: () => table, rpc: mocks.rpc })
  mocks.query.mockResolvedValue({ data: { revision: 3, entries: [entry] }, error: null })
})

describe('private planning routes', () => {
  it('requires authentication before reading or changing anything', async () => {
    mocks.auth.mockResolvedValue({ ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })
    for (const route of [GET, PUT, POST]) expect((await route(request())).status).toBe(401)
    expect(mocks.client).not.toHaveBeenCalled()
  })
  it('rejects duplicate ids, bad dates and invalid balances', async () => {
    for (const entries of [
      [entry, entry],
      [{ ...entry, date: '2026-02-31' }],
      [{ ...entry, kind: 'account', balance: 2, protected: 3 }],
      [null],
    ]) {
      expect((await PUT(request({ entries, revision: 2 }))).status).toBe(400)
    }
    expect(table.update).not.toHaveBeenCalled()
  })
  it('compares the revision in the update, reports conflicts and forbids response caching', async () => {
    const body = { entries: [entry], revision: 2 }
    const response = await PUT(request(body))
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(table.update).toHaveBeenCalledWith({ ...body, revision: 3 })
    expect(table.eq).toHaveBeenCalledWith('revision', 2)
    mocks.query.mockResolvedValue({ data: null, error: null })
    expect((await PUT(request(body))).status).toBe(409)
    expect((await GET(request())).status).toBe(503)
    mocks.query.mockResolvedValue({ data: null, error: { message: 'private SQL error' } })
    expect((await GET(request())).status).toBe(503)
  })
  it('validates the split and sets the Mexico City posting date on the server', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-12T02:30:00Z'))
      const id = '11111111-1111-4111-8111-111111111111'
      const body = { action: 'debt', id, paymentId: id, amount: 10, interest: 1, balance: 30 }
      expect((await POST(request({ ...body, interest: 11 }))).status).toBe(400)
      expect(mocks.rpc).not.toHaveBeenCalled()
      mocks.rpc.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { code: 'P0001' } })
      expect((await POST(request(body))).status).toBe(200)
      expect(mocks.rpc).toHaveBeenCalledWith('finance_record_payment', { p_request: body, p_today: '2026-12-11' })
      expect((await POST(request(body))).status).toBe(409)
    } finally {
      vi.useRealTimers()
    }
  })
})
