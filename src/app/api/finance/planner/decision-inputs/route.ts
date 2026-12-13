import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { getAdminClientInfo, ConfigError, configErrorResponse, withDegradedHeader } from '@/lib/supabase-admin'
import { householdBase, type DecisionSnapshot, type RetirementBalances } from '@/lib/family-decision'
import { loadCryptoInputs } from '@/lib/server/crypto'
import { buildSummary } from '@/lib/server/summary'
import { getWestProjection, WestTargetNotFoundError } from '@/lib/server/west'

export async function GET(req: NextRequest) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  try {
    const { client, degraded } = getAdminClientInfo()
    const now = new Date()
    // The summary needs the very same schedule to identify unposted balloons.
    // WEST is mandatory here, even though the dashboard can run without it.
    // Coin quantities feed goal progress. Their market value cannot fund a
    // payoff, so avoid pricing and expose only the savings history and GBM rate.
    const cryptoInputs = loadCryptoInputs(client, 'quantities')
    const projection = getWestProjection(client, { now, cryptoInputs })
    const [west, summary, retirement] = await Promise.all([
      projection,
      buildSummary(client, { now, months: 3, west: projection, cryptoInputs }),
      client.from('finance_retirement').select('*').order('owner'),
    ])
    if (retirement.error) throw retirement.error
    const records = (retirement.data || []) as RetirementBalances['records']
    const body: DecisionSnapshot = {
      base: householdBase(summary, west, { records }),
      west: {
        as_of: west.as_of,
        target: west.target,
        current_status: { amount_paid: west.current_status.amount_paid },
        assumptions: {
          investment_return: west.assumptions.investment_return,
          investment_return_basis: west.assumptions.investment_return_basis,
        },
        behavioral: { monthly_net_savings_history: west.behavioral.monthly_net_savings_history },
      },
    }
    return withDegradedHeader(NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } }), degraded)
  } catch (e) {
    if (e instanceof ConfigError) return configErrorResponse(e)
    if (e instanceof WestTargetNotFoundError) return NextResponse.json({ error: 'No active target found' }, { status: 404 })
    return NextResponse.json({ error: 'Household figures are unavailable' }, { status: 503 })
  }
}
