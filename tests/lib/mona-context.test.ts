import { describe, expect, it } from 'vitest'
import { buildMonaFinancialContext } from '@/lib/mona-context.mjs'

describe('Mona historical savings context', () => {
  it('provides September recorded savings separately from October projections', () => {
    const row = {
      month: '2026-09-01',
      owner: 'total',
      gross_income: 200000,
      total_expenses: 120000,
      net_savings: 80000,
    }
    const context = buildMonaFinancialContext(
      {
        summary: {
          month_projection: { projected_savings: 117142 },
          spending: { by_month: [{ month: '2026-09', total: 120000 }] },
        },
        savings: { data: [row] },
      },
      new Date('2026-10-15T03:00:00Z'),
    )
    expect(context).toContain(JSON.stringify(row))
    expect(context).toContain('not proof of a GBM transfer')
    expect(context).toContain('"projected_savings":117142')
    expect(context).toContain('2026-10-15T03:00:00.000Z')
  })

  it.each([null, { data: [] }])('identifies missing savings rather than substituting scheduled income', (savings) => {
    const context = buildMonaFinancialContext({ savings })
    expect(context).toContain('unavailable; do not use current projections or scheduled income as historical savings')
    expect(context).toContain('do not infer current balances from conversation history')
  })
})
