import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { configErrorResponse, getAdminClient } from '@/lib/supabase-admin'
import {
  dropDefaultIncomeColumns, isMissingIncomeColumn, PENDING_INCOME_MIGRATION_MESSAGE, scheduleOrderError, validateIncomeSchedule,
} from '@/lib/recurring-income'

// Service role like every other route: a missing key answers 503 'config',
// never a silent anon-key write that RLS turns into a raw PGRST116 500.
function adminOrError(): { supabase: SupabaseClient } | { response: Response } {
  try {
    return { supabase: getAdminClient() }
  } catch (err) {
    return { response: configErrorResponse(err) }
  }
}

// PUT /api/finance/recurring-income/:id — update entry
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  const { id } = await params
  const admin = adminOrError()
  if ('response' in admin) return admin.response

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const allowedFields = ['name', 'amount', 'owner', 'category', 'recurrence', 'day_of_month', 'active', 'notes', 'start_date', 'end_date', 'currency']
  const update: Record<string, unknown> = {}
  for (const field of allowedFields) {
    if (field in body) update[field] = body[field]
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
  }

  if (update.amount !== undefined) {
    update.amount = Number(update.amount)
    if (!((update.amount as number) > 0)) return NextResponse.json({ error: 'amount must be a positive number' }, { status: 400 })
  }
  if (update.day_of_month !== undefined) update.day_of_month = Number(update.day_of_month)
  const schedule = validateIncomeSchedule(update)
  if (!schedule.ok) return NextResponse.json({ error: schedule.error }, { status: 400 })
  Object.assign(update, schedule.values)

  // end_date must not precede start_date: check against the stored value of
  // whichever one this update leaves alone.
  if ('start_date' in update || 'end_date' in update) {
    let start = update.start_date as string | null | undefined
    let end = update.end_date as string | null | undefined
    if (!('start_date' in update && 'end_date' in update)) {
      const { data: current, error: readError } = await admin.supabase
        .from('finance_recurring_income').select('*').eq('id', id).single()
      if (readError && readError.code !== 'PGRST116') return NextResponse.json({ error: readError.message }, { status: 500 })
      if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      if (!('start_date' in update)) start = current.start_date
      if (!('end_date' in update)) end = current.end_date
    }
    const orderError = scheduleOrderError(start, end)
    if (orderError) return NextResponse.json({ error: orderError }, { status: 400 })
  }

  const write = (u: Record<string, unknown>) => admin.supabase
    .from('finance_recurring_income')
    .update(u)
    .eq('id', id)
    .select()
    .single()
  let { data, error } = await write(update)
  if (error && isMissingIncomeColumn(error)) {
    // Before the migration: MXN / no end date is what the old schema already means.
    const legacy = dropDefaultIncomeColumns(update)
    if (!legacy) return NextResponse.json({ error: PENDING_INCOME_MIGRATION_MESSAGE, reason: 'migration_pending' }, { status: 409 })
    if (Object.keys(legacy).length === 0) return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
    ;({ data, error } = await write(legacy))
  }

  if (error) return NextResponse.json({ error: error.message }, { status: error.code === '23514' ? 400 : 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ data })
}

// DELETE /api/finance/recurring-income/:id — soft delete (set active=false)
// Hard delete only if ?hard=true
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  const { id } = await params
  const admin = adminOrError()
  if ('response' in admin) return admin.response

  const hard = req.nextUrl.searchParams.get('hard') === 'true'

  if (hard) {
    const { error } = await admin.supabase
      .from('finance_recurring_income')
      .delete()
      .eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ deleted: true })
  }

  // Soft delete — deactivate only
  const { data, error } = await admin.supabase
    .from('finance_recurring_income')
    .update({ active: false })
    .eq('id', id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ data, deactivated: true })
}
