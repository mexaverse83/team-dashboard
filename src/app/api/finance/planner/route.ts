import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { getAdminClient, ConfigError, configErrorResponse } from '@/lib/supabase-admin'
import { validEntry, type PlanState } from '@/lib/household-plan'

async function handle(req: NextRequest, write: boolean) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  try {
    const db = getAdminClient()
    const table = db.from('finance_household_plan')
    const columns = 'revision,entries'
    let query
    if (write) {
      const state: PlanState | null = await req.json().catch(() => null)
      if (
        !state ||
        !Number.isSafeInteger(state.revision) ||
        state.revision < 0 ||
        !Array.isArray(state.entries) ||
        state.entries.length > 1000 ||
        JSON.stringify(state).length > 500000 ||
        state.entries.some((e) => !validEntry(e)) ||
        new Set(state.entries.map((e) => e.id)).size !== state.entries.length
      ) {
        return NextResponse.json({ error: 'Invalid plan' }, { status: 400 })
      }
      query = table
        .update({ entries: state.entries, revision: state.revision + 1 })
        .eq('id', 1)
        .eq('revision', state.revision)
        .select(columns)
    } else {
      query = table.select(columns).eq('id', 1)
    }
    const { data, error } = await query.maybeSingle()
    if (error || (!data && !write))
      return NextResponse.json({ error: 'Shared planning is unavailable' }, { status: 503 })
    if (!data) return NextResponse.json({ error: 'Plan changed. Refresh before saving again.' }, { status: 409 })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    if (e instanceof ConfigError) return configErrorResponse(e)
    return NextResponse.json({ error: 'Shared planning is unavailable' }, { status: 503 })
  }
}
export const GET = (req: NextRequest) => handle(req, false)
export const PUT = (req: NextRequest) => handle(req, true)
