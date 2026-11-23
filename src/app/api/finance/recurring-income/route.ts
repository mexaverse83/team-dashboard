import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { configErrorResponse, getAdminClient } from '@/lib/supabase-admin'
import { mexicoCityToday } from '@/lib/dates'
import {
  dropDefaultIncomeColumns, incomeCurrency, isMissingIncomeColumn, monthlyRecurringIncomeMxn,
  PENDING_INCOME_MIGRATION_MESSAGE, recurringIncomeStatus, scheduleOrderError, validateIncomeSchedule,
} from '@/lib/recurring-income'
import { incomeUsdMxn } from '@/lib/server/income-fx'

// Service role in production; a missing key answers 503 instead of RLS-empty data.
function getSupabase() {
  return getAdminClient()
}

// GET /api/finance/recurring-income — list all (active first, then inactive).
// Each row also carries `currency` (MXN when the column is missing), its
// `status` today (upcoming / live / ended) and `monthly_mxn` (USD rows at the
// live USD/MXN rate, reported in `usd_mxn`).
export async function GET(req: NextRequest) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  try {
    getSupabase()
  } catch (err) {
    return configErrorResponse(err)
  }

  const { data, error } = await getSupabase()
    .from('finance_recurring_income')
    .select('*')
    .order('active', { ascending: false })
    .order('amount', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const rows = (data || []) as Array<Record<string, unknown>>
  const fx = await incomeUsdMxn(rows).catch(() => null)
  const today = mexicoCityToday()
  const enriched = rows.map(row => {
    const monthly = monthlyRecurringIncomeMxn(row, fx?.rate ?? null)
    return {
      ...row,
      currency: incomeCurrency(row),
      end_date: (row.end_date as string | null | undefined) ?? null,
      status: recurringIncomeStatus(row, today),
      monthly_mxn: monthly === null ? null : Math.round(monthly),
    }
  })
  return NextResponse.json({
    data: enriched,
    usd_mxn: fx ? { rate: Math.round(fx.rate * 10000) / 10000, source: fx.source } : null,
    // The currency / end_date columns are missing until the 2026-11 migration runs.
    migration_pending: rows.length > 0 && !('currency' in rows[0] && 'end_date' in rows[0]),
  })
}

// POST /api/finance/recurring-income — create new entry
export async function POST(req: NextRequest) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  try {
    getSupabase()
  } catch (err) {
    return configErrorResponse(err)
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { name, amount, owner, category, recurrence, day_of_month, active, notes } = body

  if (!name || amount === undefined || !owner || !category || !recurrence || !day_of_month) {
    return NextResponse.json({ error: 'Missing required fields: name, amount, owner, category, recurrence, day_of_month' }, { status: 400 })
  }
  if (!(Number(amount) > 0)) return NextResponse.json({ error: 'amount must be a positive number' }, { status: 400 })
  const schedule = validateIncomeSchedule({ currency: body.currency, start_date: body.start_date, end_date: body.end_date })
  if (!schedule.ok) return NextResponse.json({ error: schedule.error }, { status: 400 })
  const { currency, start_date, end_date } = schedule.values as { currency: string; start_date: string | null; end_date: string | null }
  const orderError = scheduleOrderError(start_date, end_date)
  if (orderError) return NextResponse.json({ error: orderError }, { status: 400 })

  const row: Record<string, unknown> = {
    name,
    amount: Number(amount),
    owner,
    category,
    recurrence,
    day_of_month: Number(day_of_month),
    active: active !== false,
    notes: notes || null,
    start_date,
    currency,
    end_date,
  }
  const insert = (r: Record<string, unknown>) => getSupabase().from('finance_recurring_income').insert(r).select().single()
  let { data, error } = await insert(row)
  if (error && isMissingIncomeColumn(error)) {
    // Before the migration: an MXN row with no end date is exactly what the old schema holds.
    const legacy = dropDefaultIncomeColumns(row)
    if (!legacy) return NextResponse.json({ error: PENDING_INCOME_MIGRATION_MESSAGE, reason: 'migration_pending' }, { status: 409 })
    ;({ data, error } = await insert(legacy))
  }

  if (error) return NextResponse.json({ error: error.message }, { status: error.code === '23514' ? 400 : 500 })
  return NextResponse.json({ data }, { status: 201 })
}
