'use client'

import { useState, useEffect, useMemo } from 'react'
import { Plus, Pencil, Trash2, RefreshCw, AlertTriangle } from 'lucide-react'
import { GlassCard } from '@/components/ui/glass-card'
import { Page, PageHeader } from '@/components/ui/page'
import { Button } from '@/components/ui/button'
import { MoneyText } from '@/components/ui/money-text'
import { StatusPill } from '@/components/ui/status-pill'
import { Modal } from '@/components/ui/modal'
import { Segmented } from '@/components/ui/segmented'
import { inputCls } from '@/lib/form-style'
import { FinanceRecurringIncome } from '@/lib/finance-types'
import { cn } from '@/lib/utils'
import { OWNERS } from '@/lib/owners'
import { localDateKey } from '@/lib/dates'
import { formatDateShort, formatMoney } from '@/lib/format'
import { incomeCurrency, monthlyRecurringIncomeMxn, recurringIncomeStatus, type IncomeCurrency } from '@/lib/recurring-income'

const OWNER_LABELS: Record<string, string> = { bernardo: OWNERS[0], laura: OWNERS[1], joint: 'Joint' }
const CATEGORY_LABELS: Record<string, string> = {
  salary: 'Salary', freelance: 'Freelance', passive: 'Passive', bonus: 'Bonus', other: 'Other',
}
const RECURRENCE_LABELS: Record<string, string> = {
  monthly: 'Monthly', bimonthly: 'Bimonthly', annual: 'Annual',
}

type IncomeForm = Omit<FinanceRecurringIncome, 'id' | 'created_at' | 'updated_at' | 'currency' | 'end_date'> & {
  currency: IncomeCurrency
  end_date: string | null
}

const empty: IncomeForm = {
  name: '', amount: 0, owner: 'bernardo', category: 'salary',
  recurrence: 'monthly', day_of_month: 1, active: true, notes: null, start_date: null,
  currency: 'MXN', end_date: null,
}

const CURRENCY_OPTIONS = [{ value: 'MXN', label: 'MXN' }, { value: 'USD', label: 'USD' }] as const

const todayStr = () => localDateKey()
const label = 'mb-1 block text-xs font-medium text-fg-secondary'

// The GET adds `status` and `monthly_mxn` (USD rows at the live rate);
// end_date / currency are missing until the 2026-11 migration runs.
type IncomeRow = FinanceRecurringIncome & {
  pay_month?: number | null
  status?: 'upcoming' | 'live' | 'ended'
  monthly_mxn?: number | null
}
type UsdRate = { rate: number; source: string } | null

const hasEnded = (i: IncomeRow) => recurringIncomeStatus(i, todayStr()) === 'ended'

/**
 * Active rows that share a name. The processor dedupes postings by name, so
 * two live "Freelance" rows race and the month's post flips between them (AUTO-11).
 */
export function duplicateActiveNames(items: IncomeRow[]): Array<{ name: string; amounts: number[] }> {
  const groups = new Map<string, IncomeRow[]>()
  for (const item of items) {
    if (!item.active || hasEnded(item)) continue
    const key = item.name.trim().toLowerCase()
    groups.set(key, [...(groups.get(key) || []), item])
  }
  return Array.from(groups.values()).filter(g => g.length > 1).map(g => ({ name: g[0].name, amounts: g.map(i => i.amount) }))
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// A row with a future start_date is configured but not yet earning, and one
// past its end_date has stopped — the processor skips both and the summary
// excludes them, so totals here must too.
const hasStarted = (i: FinanceRecurringIncome) => recurringIncomeStatus(i, todayStr()) !== 'upcoming'
const isLive = (i: IncomeRow) => i.active && recurringIncomeStatus(i, todayStr()) === 'live'

/** Monthly MXN: the server's figure (USD at the live rate), else computed; null = USD without a rate. */
function monthlyMxnOf(i: IncomeRow, rate: number | null): number | null {
  if (i.monthly_mxn !== undefined) return i.monthly_mxn
  return monthlyRecurringIncomeMxn(i, rate)
}

export function IncomeClient() {
  const [items, setItems] = useState<IncomeRow[]>([])
  const [usdRate, setUsdRate] = useState<UsdRate>(null)
  const [migrationPending, setMigrationPending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<FinanceRecurringIncome | null>(null)
  const [form, setForm] = useState<IncomeForm>({ ...empty })
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/finance/recurring-income')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setItems(json.data || [])
      setUsdRate(json.usd_mxn ?? null)
      setMigrationPending(json.migration_pending === true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const duplicates = useMemo(() => duplicateActiveNames(items), [items])

  // Monthly rows running today, in MXN (a USD salary at the live rate).
  const liveMonthly = useMemo(
    () => items.filter(i => isLive(i) && i.recurrence === 'monthly'),
    [items]
  )
  const totalActive = useMemo(
    () => liveMonthly.reduce((s, i) => s + (monthlyMxnOf(i, usdRate?.rate ?? null) ?? 0), 0),
    [liveMonthly, usdRate]
  )
  const unconverted = liveMonthly.filter(i => monthlyMxnOf(i, usdRate?.rate ?? null) === null).length

  const byOwner = useMemo(() => {
    const m: Record<string, number> = {}
    for (const i of liveMonthly) {
      m[i.owner] = (m[i.owner] || 0) + (monthlyMxnOf(i, usdRate?.rate ?? null) ?? 0)
    }
    return m
  }, [liveMonthly, usdRate])

  const openAdd = () => {
    setEditing(null)
    setError(null)
    setForm({ ...empty })
    setShowForm(true)
  }

  const openEdit = (item: FinanceRecurringIncome) => {
    setEditing(item)
    setError(null)
    setForm({
      name: item.name, amount: item.amount, owner: item.owner,
      category: item.category, recurrence: item.recurrence,
      day_of_month: item.day_of_month, active: item.active, notes: item.notes,
      start_date: item.start_date ?? null,
      currency: incomeCurrency(item), end_date: item.end_date ?? null,
    })
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.name || !form.amount) return
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setError('The end date must be on or after the start date')
      return
    }
    setSaving(true)
    try {
      const url = editing
        ? `/api/finance/recurring-income/${editing.id}`
        : '/api/finance/recurring-income'
      const method = editing ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setShowForm(false)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (item: FinanceRecurringIncome) => {
    try {
      await fetch(`/api/finance/recurring-income/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !item.active }),
      })
      await load()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Deactivate this income source? (soft delete — can be re-enabled)')) return
    setDeleting(id)
    try {
      await fetch(`/api/finance/recurring-income/${id}`, { method: 'DELETE' })
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setDeleting(null)
    }
  }

  return (
    <Page>
      <PageHeader
        title="Income"
        description="Auto-registered on the 1st of each month"
        actions={<Button onClick={openAdd} className="w-full sm:w-auto"><Plus className="h-4 w-4" aria-hidden="true" /> Add source</Button>}
      />

      {duplicates.length > 0 && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-bg p-3 text-sm text-fg">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="space-y-1">
            {duplicates.map(d => (
              <p key={d.name}>
                <strong>{d.amounts.length} active sources are named &ldquo;{d.name}&rdquo;</strong> ({d.amounts.map(a => formatMoney(a)).join(' and ')}).
                Only one posts each month and which one can change, so deactivate the old amount or give it an end date.
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <GlassCard className="col-span-2 p-4 sm:col-span-1">
          <p className="mb-1 text-xs font-medium text-fg-tertiary">Total monthly</p>
          <MoneyText value={totalActive} className="num-metric block !text-left text-2xl font-semibold text-fg" />
          <p className="text-xs text-fg-tertiary mt-1">
            {unconverted > 0 ? 'USD income left out: no exchange rate right now' : usdRate ? `Active sources · USD at ${usdRate.rate.toFixed(2)}` : 'Active sources only'}
          </p>
        </GlassCard>
        {Object.entries(byOwner).map(([owner, amt]) => (
          <GlassCard key={owner} className="p-4">
            <p className="mb-1 truncate text-xs font-medium text-fg-tertiary">{OWNER_LABELS[owner] || owner}</p>
            <MoneyText value={amt} className="num-metric block !text-left text-2xl font-semibold text-fg" />
            <p className="text-xs text-fg-tertiary mt-1">{Math.round((amt / totalActive) * 100)}% of household</p>
          </GlassCard>
        ))}
      </div>

      {/* Error */}
      {error && !showForm && (
        <div role="alert" className="rounded-xl border border-negative/40 bg-negative-bg px-3 py-2 text-sm text-fg">{error}</div>
      )}

      {/* Income list */}
      <GlassCard>
        {loading ? (
          <div className="p-8 text-center text-fg-secondary">Loading…</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-fg-secondary">No income sources yet. Add one above.</div>
        ) : (
          <div className="divide-y divide-border">
            {items.map(item => (
              <div key={item.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-1 py-3 hover:bg-surface-2 transition-colors sm:flex sm:gap-4 sm:px-4 sm:py-2.5", !item.active && "opacity-50")}>
                <div className="row-span-2 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-fg truncate">{item.name}</span>
                    {item.active && !hasStarted(item) && <StatusPill className="text-xs" tone="neutral">Starts {formatDateShort(item.start_date!)}</StatusPill>}
                    {item.active && hasStarted(item) && item.end_date && !hasEnded(item) && <StatusPill className="text-xs" tone="neutral">Ends {formatDateShort(item.end_date)}</StatusPill>}
                    {item.active && hasEnded(item) && <StatusPill className="text-xs" tone="neutral">Ended {formatDateShort(item.end_date!)}</StatusPill>}
                    {!item.active && <StatusPill className="text-xs" tone="neutral">Inactive</StatusPill>}
                  </div>
                  <p className="flex items-center gap-1.5 flex-wrap text-sm text-fg-secondary mt-0.5">
                    <span>{OWNER_LABELS[item.owner] || item.owner}</span>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[0.6875rem] bg-surface-2">{CATEGORY_LABELS[item.category] || item.category}</span>
                    <span className="text-xs text-fg-tertiary">{RECURRENCE_LABELS[item.recurrence] || item.recurrence}{item.pay_month ? ` · ${MONTH_NAMES[item.pay_month - 1] ?? ''}` : ''}{' · '}Day {item.day_of_month}</span>
                  </p>
                  {item.notes && (
                    <p className="text-xs text-fg-tertiary mt-0.5 italic">{item.notes}</p>
                  )}
                </div>
                <div className="text-right shrink-0 self-end sm:self-auto">
                  {incomeCurrency(item) === 'USD' ? (
                    <>
                      <MoneyText value={item.amount} currency="USD" showCurrency className={cn("num-metric block whitespace-nowrap text-base font-semibold sm:text-lg", isLive(item) ? "text-positive" : "text-fg-secondary")} />
                      <p className="whitespace-nowrap text-xs text-fg-tertiary">
                        {monthlyMxnOf(item, usdRate?.rate ?? null) === null
                          ? 'no rate yet'
                          : <>≈ <MoneyText value={monthlyMxnOf(item, usdRate?.rate ?? null)} />/mo</>}
                      </p>
                    </>
                  ) : (
                    <>
                      <MoneyText value={item.amount} sign="always" className={cn("num-metric block whitespace-nowrap text-base font-semibold sm:text-lg", isLive(item) ? "text-positive" : "text-fg-secondary")} />
                      <p className="text-xs text-fg-tertiary">/mo</p>
                    </>
                  )}
                </div>
                <div className="-mr-1.5 flex items-center justify-end gap-0.5 shrink-0 self-start sm:mr-0 sm:gap-1 sm:self-auto">
                  {/* Toggle active — 40px touch target wrapping the 40×20 track */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.active}
                    aria-label={`${item.name} auto-registers monthly`}
                    onClick={() => handleToggle(item)}
                    title={item.active ? 'Deactivate' : 'Activate'}
                    className="flex h-11 w-12 items-center justify-center"
                  >
                    <span className={cn(
                      "relative block w-10 h-5 rounded-full transition-colors",
                      item.active ? "bg-positive" : "bg-surface-3"
                    )}>
                      <span className={cn(
                        "absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all",
                        item.active ? "left-5" : "left-0.5"
                      )} />
                    </span>
                  </button>
                  <Button variant="ghost" size="icon" aria-label={`Edit ${item.name}`} onClick={() => openEdit(item)}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`Deactivate ${item.name}`} onClick={() => handleDelete(item.id)} disabled={deleting === item.id} className="hover:text-negative">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
            {/* Footer total */}
            <div className="flex items-center justify-between gap-3 px-3 py-3 bg-surface-2 sm:px-5">
              <span className="text-sm font-medium text-fg-secondary">
                Total active monthly income
              </span>
              <MoneyText value={totalActive} sign="always" className="num-metric shrink-0 whitespace-nowrap text-lg font-semibold text-positive" />
            </div>
          </div>
        )}
      </GlassCard>

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? 'Edit income source' : 'Add income source'}>
        <form onSubmit={e => { e.preventDefault(); void handleSave() }} className="space-y-3">
          <div>
            <label htmlFor="ri-name" className={label}>Name</label>
            <input id="ri-name" type="text" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Nexaminds Salary" className={inputCls} />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
            <div>
              <label htmlFor="ri-amount" className={label}>Amount ({form.currency})</label>
              <input id="ri-amount" type="number" inputMode="decimal" value={form.amount || ''} onChange={e => setForm(f => ({ ...f, amount: Number(e.target.value) }))}
                placeholder={form.currency === 'USD' ? '7500' : '120000'} className={inputCls} />
            </div>
            <div>
              <span id="ri-currency-label" className={label}>Currency</span>
              <Segmented ariaLabel="Currency" ariaLabelledBy="ri-currency-label" options={CURRENCY_OPTIONS} value={form.currency}
                onChange={currency => setForm(f => ({ ...f, currency }))} />
            </div>
          </div>
          {form.currency === 'USD' && (
            <p className="-mt-1 text-xs text-fg-tertiary">
              Posts in USD at the live USD/MXN rate on the pay day{usdRate ? ` (now ${usdRate.rate.toFixed(2)}${form.amount ? `, ≈ ${formatMoney(form.amount * usdRate.rate)}` : ''})` : ''}. With no rate it waits for the next run.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ri-owner" className={label}>Owner</label>
              <select id="ri-owner" value={form.owner} onChange={e => setForm(f => ({ ...f, owner: e.target.value }))} className={inputCls}>
                <option value="bernardo">{OWNERS[0]}</option>
                <option value="laura">{OWNERS[1]}</option>
                <option value="joint">Joint</option>
              </select>
            </div>
            <div>
              <label htmlFor="ri-category" className={label}>Category</label>
              <select id="ri-category" value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value as FinanceRecurringIncome['category'] }))} className={inputCls}>
                <option value="salary">Salary</option>
                <option value="freelance">Freelance</option>
                <option value="passive">Passive</option>
                <option value="bonus">Bonus</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ri-recurrence" className={label}>Recurrence</label>
              <select id="ri-recurrence" value={form.recurrence} onChange={e => setForm(f => ({ ...f, recurrence: e.target.value as FinanceRecurringIncome['recurrence'] }))} className={inputCls}>
                <option value="monthly">Monthly</option>
                <option value="bimonthly">Bimonthly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
            <div>
              <label htmlFor="ri-day" className={label}>Day of month</label>
              <input id="ri-day" type="number" min="1" max="28" inputMode="numeric" value={form.day_of_month}
                onChange={e => setForm(f => ({ ...f, day_of_month: Number(e.target.value) }))} className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ri-start" className={label}>Starts on (optional)</label>
              <input id="ri-start" type="date" value={form.start_date || ''} onChange={e => setForm(f => ({ ...f, start_date: e.target.value || null }))} className={inputCls} />
            </div>
            <div>
              <label htmlFor="ri-end" className={label}>Ends on (optional)</label>
              <input id="ri-end" type="date" value={form.end_date || ''} min={form.start_date || undefined} onChange={e => setForm(f => ({ ...f, end_date: e.target.value || null }))} className={inputCls} />
            </div>
          </div>
          <p className="-mt-1 text-xs text-fg-tertiary">
            Outside these dates the income is ignored — it won&apos;t auto-post or count in projections. To replace a salary, end the old one and add the new one starting the next day.
            {migrationPending && ' Currency and end dates need a database update before they can be saved.'}
          </p>
          <div>
            <label htmlFor="ri-notes" className={label}>Notes (optional)</label>
            <input id="ri-notes" type="text" value={form.notes || ''} onChange={e => setForm(f => ({ ...f, notes: e.target.value || null }))}
              placeholder="e.g. Annual review in March" className={inputCls} />
          </div>
          <label htmlFor="active-toggle" className="flex min-h-11 items-center gap-2 text-sm text-fg">
            <input type="checkbox" id="active-toggle" checked={form.active} onChange={e => setForm(f => ({ ...f, active: e.target.checked }))} className="h-4 w-4 rounded" />
            Active (auto-register monthly)
          </label>
          {error && <p role="alert" className="rounded-xl border border-negative/40 bg-negative-bg px-3 py-2 text-sm text-fg">{error}</p>}
          <div className="flex gap-3 pt-2">
            <Button variant="secondary" size="lg" className="flex-1" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" size="lg" className="flex-1" disabled={saving || !form.name || !form.amount}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add source'}
            </Button>
          </div>
        </form>
      </Modal>

      <p className="flex items-center gap-2 text-xs text-fg-tertiary">
        <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Auto-registered entries show the repeat icon in Transactions. The daily automation posts them on their day.
      </p>
    </Page>
  )
}
