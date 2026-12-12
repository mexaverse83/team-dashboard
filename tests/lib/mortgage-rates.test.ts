// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { archivedRates, banxicoTable, readMortgageRates } from '@/lib/mortgage-rates'
import { GET } from '@/app/api/finance/mortgage-rates/route'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'

vi.mock('@/lib/finance-api-auth', () => ({ authorizeFinanceRequest: vi.fn() }))
const auth = vi.mocked(authorizeFinanceRequest)
const request = new NextRequest('https://example.com/api/finance/mortgage-rates')
const example = (value = '11.20') =>
  'CF303' +
  [
    [21, 10.7],
    [23, 13.7],
    [24, 9],
    [26, value],
  ]
    .map(
      ([id, n]) =>
        '<table id="tablaObservaciones_nodo_SF434' +
        id +
        '"><tr><th>Sep 2026</th><th>Oct 2026</th></tr><tr><td>1</td><td>' +
        n +
        '</td></tr></table>',
    )
    .join('')
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
describe('Mexican fixed mortgage rates', () => {
  it('reads the correct official series and accepts only a complete, aligned observation', () => {
    expect(readMortgageRates(example(), '2026-12-01')).toEqual({
      ...archivedRates,
      source: 'CF303',
      cat: 13.7,
      rate: 11.2,
    })
    expect(readMortgageRates(example('N/E'), '2026-12-01')).toBeNull()
    expect(readMortgageRates(example().replace('Oct 2026', 'Nov 2026'), '2026-12-01')).toBeNull()
    expect(readMortgageRates(example(), '2026-09-02')).toBeNull()
  })
  it('checks authorization before any upstream request', async () => {
    auth.mockResolvedValue({ ok: false, response: new NextResponse(null, { status: 401 }) })
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect((await GET(request)).status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('fetches only the public series and clearly identifies the archive when unavailable', async () => {
    auth.mockResolvedValue({ ok: true, method: 'user' })
    const fetcher = vi.fn().mockRejectedValue(new Error('timeout'))
    vi.stubGlobal('fetch', fetcher)
    expect(await (await GET(request)).json()).toEqual(archivedRates)
    expect(fetcher).toHaveBeenCalledWith(banxicoTable, expect.objectContaining({ next: { revalidate: 43200 } }))
    expect(fetcher.mock.calls[0][1].headers).toBeUndefined()
  })
})
