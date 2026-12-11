import { NextRequest, NextResponse } from 'next/server'
import { authorizeFinanceRequest } from '@/lib/finance-api-auth'
import { getAdminClient, ConfigError, configErrorResponse } from '@/lib/supabase-admin'
import { isValidDateKey, mexicoCityToday } from '@/lib/dates'

const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v)
const money = (v: unknown): v is number =>
  typeof v === 'number' && v >= 0 && v < 1e10 && Math.round(v * 100) / 100 === v

function valid(p: Record<string, unknown>) {
  if (!p || !uuid(p.id) || JSON.stringify(p).length > 16000) return false
  switch (p.action) {
    case 'post':
    case 'remove':
      return typeof p.paid === 'number' && Number.isInteger(p.paid) && p.paid >= 0
    case 'create':
      return (
        typeof p.name === 'string' &&
        !!p.name.trim() &&
        typeof p.start_date === 'string' &&
        isValidDateKey(p.start_date) &&
        money(p.total_amount) &&
        uuid(p.category_id) &&
        typeof p.installment_count === 'number' &&
        Number.isInteger(p.installment_count) &&
        p.installment_count >= 1 &&
        p.installment_count <= 120 &&
        p.total_amount >= p.installment_count / 100
      )
    case 'debt':
      return (
        uuid(p.paymentId) &&
        money(p.balance) &&
        money(p.amount) &&
        p.amount > 0 &&
        money(p.interest) &&
        p.amount >= p.interest &&
        Math.round((p.amount - p.interest) * 100) <= Math.round(p.balance * 100)
      )
    default:
      return false
  }
}

export async function POST(req: NextRequest) {
  const auth = await authorizeFinanceRequest(req)
  if (!auth.ok) return auth.response
  const body = await req.json().catch(() => null)
  if (!valid(body)) return NextResponse.json({ error: 'Check payment details' }, { status: 400 })
  try {
    const { error } = await getAdminClient().rpc('finance_record_payment', {
      p_request: body,
      p_today: mexicoCityToday(),
    })
    if (error) {
      if (['P0001', '23505'].includes(error.code))
        return NextResponse.json({ error: 'Record changed. Refresh before trying again.' }, { status: 409 })
      return NextResponse.json({ error: 'Payment service unavailable' }, { status: 503 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof ConfigError) return configErrorResponse(e)
    return NextResponse.json({ error: 'Payment could not be confirmed' }, { status: 503 })
  }
}
