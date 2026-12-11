'use client'

import { useMemo, useState } from 'react'
import { Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { CardTransfers } from './card-transfers'
import { OWNERS } from '@/lib/owners'
import { PAYMENT_METHODS, type PaymentMethod } from '@/lib/payment-methods'
import { formatMoney } from '@/lib/format'
import type { FinanceCategory, FinanceTransaction } from '@/lib/finance-types'
import type { FinanceRule } from '@/lib/finance-rules'
import {
  reviewImport,
  csvRowsToCandidates,
  parseCsvText,
  pdfRowsToCandidates,
  type CsvField,
  type ImportRow,
  type ParsedCsv,
  type ParsedTransaction,
} from '@/lib/transaction-import'

function notifyWolff(body: Record<string, unknown>) {
  fetch('/api/finance/wolff-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: crypto.randomUUID(), ...body }),
  }).catch(() => {})
}

const CSV_FIELDS: CsvField[] = ['date', 'amount', 'description', 'merchant']

export interface ImportDialogProps {
  open: boolean
  onClose: () => void
  categories: FinanceCategory[]
  rules: FinanceRule[]
  existing: FinanceTransaction[]
  owner: string
  onImported: () => void
}

export function ImportDialog({ open, onClose, categories, rules, existing, owner, onImported }: ImportDialogProps) {
  const [csv, setCsv] = useState<ParsedCsv | null>(null)
  const [pdfRows, setPdfRows] = useState<ParsedTransaction[]>([])
  const [mode, setMode] = useState<'csv' | 'pdf' | null>(null)
  const [parsing, setParsing] = useState(false)
  const [parseError, setParseError] = useState('')
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<{ success: number; skipped: number; batch: string; stamp: string } | null>(null)
  const [review, setReview] = useState(false)
  const [person, setPerson] = useState('')
  const [method, setMethod] = useState<PaymentMethod | ''>('')
  const [selected, setSelected] = useState<Record<number, boolean>>({})
  const [category, setCategory] = useState<Record<number, string>>({})
  const [direction, setDirection] = useState<Record<number, ImportRow['type']>>({})
  const [expected, setExpected] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [undo, setUndo] = useState(false)
  const resetChoices = () => {
    setSelected({})
    setCategory({})
    setDirection({})
    setExpected('')
  }
  const reset = () => {
    setCsv(null)
    setPdfRows([])
    setMode(null)
    setResult(null)
    setParseError('')
    setReview(false)
    setMethod('')
    setPerson('')
    resetChoices()
    setUncertain(false)
    setUndo(false)
  }
  const close = () => {
    if (importing || parsing) return
    reset()
    onClose()
  }
  const who = person || owner || OWNERS[0]
  const candidates = useMemo(
    () => (mode === 'pdf' ? pdfRowsToCandidates(pdfRows) : csv ? csvRowsToCandidates(csv.rows, csv.columnMap) : []),
    [mode, pdfRows, csv],
  )
  const decisions = useMemo(
    () =>
      reviewImport(
        candidates.map((c, i) => ({ ...c, type: direction[i] ?? c.type })),
        { rules, categories, existing, owner: who, method: method || null },
      ),
    [candidates, direction, rules, categories, existing, who, method],
  )
  const included = (i: number) => selected[i] ?? !decisions[i].reason
  const rows = decisions.flatMap(({ row }, i) =>
    row && included(i) ? [{ ...row, category_id: category[i] ?? row.category_id }] : [],
  )
  const expenses = rows.filter((row) => row.type === 'expense')
  const total = expenses.reduce((s, r) => s + r.amount, 0)
  const income = rows.reduce((s, r) => (r.type === 'income' ? s + r.amount : s), 0)
  const mismatch = !!expected && Math.round(Number(expected) * 100) !== Math.round(total * 100)
  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setParseError('')
    if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
      setParsing(true)
      try {
        const { parseBBVAPdf } = await import('@/lib/pdf-parser')
        const rows = await parseBBVAPdf(file)
        if (rows.length > 0) {
          setPdfRows(rows)
          setMode('pdf')
          setMethod('bbva_infinite')
          setReview(true)
        } else setParseError('No transactions found in this PDF. Try a CSV export instead.')
      } catch {
        setParseError('Could not read this PDF. Try a CSV export instead.')
      }
      setParsing(false)
      return
    }
    setParsing(true)
    const reader = new FileReader()
    reader.onerror = () => {
      setParsing(false)
      setParseError('Could not read this CSV.')
    }
    reader.onloadend = () => setParsing(false)
    reader.onload = (evt) => {
      const parsed = parseCsvText(String(evt.target?.result || ''))
      if (!parsed) {
        setParseError('This CSV has no rows to import.')
        return
      }
      setCsv(parsed)
      setMode('csv')
    }
    reader.readAsText(file)
  }

  async function runImport() {
    if (!rows.length || importing || uncertain || mismatch) return
    setImporting(true)
    setParseError('')
    const batch = 'import:' + crypto.randomUUID()
    const stamp = new Date().toISOString()
    try {
      const payload = rows.map((r) => ({ ...r, tags: [...r.tags, batch], updated_at: stamp }))
      const { error } = await supabase.from('finance_transactions').insert(payload)
      if (error) throw error
      setResult({ success: rows.length, skipped: candidates.length - rows.length, batch, stamp })
      onImported()
      if (expenses.length)
        notifyWolff({ kind: 'imported', type: 'expense', import_count: expenses.length, import_total: total })
    } catch {
      setParseError('Could not confirm the import. Close and refresh Activity before trying again.')
      setUncertain(true)
      onImported()
    } finally {
      setImporting(false)
    }
  }

  async function undoBatch() {
    if (!result || importing) return
    setImporting(true)
    try {
      const { error, count } = await supabase
        .from('finance_transactions')
        .delete({ count: 'exact' })
        .contains('tags', [result.batch])
        .eq('updated_at', result.stamp)
      if (error) throw error
      reset()
      setParseError('Removed ' + (count ?? 0) + ' of ' + result.success + ' imported rows. Any changed rows were kept.')
    } catch {
      setParseError('Could not confirm the undo. Refresh Activity to check this batch.')
    } finally {
      setImporting(false)
      onImported()
    }
  }

  const selectClass = 'min-h-11 min-w-0 rounded-xl border border-border bg-surface-2 px-2 text-sm text-fg'
  return (
    <Modal open={open} onClose={close} title="Import transactions">
      {parsing ? (
        <div className="flex flex-col items-center gap-3 py-8" role="status">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-info border-t-transparent" />
          <p className="text-sm text-fg-secondary">Reading the statement…</p>
        </div>
      ) : result ? (
        <div className="space-y-4">
          <div className="space-y-1 rounded-xl border border-border bg-surface-2 p-4 text-sm">
            <p className="font-semibold text-fg">
              {result.success} transaction{result.success === 1 ? '' : 's'} imported
            </p>
            <p>
              {result.skipped} excluded · Batch {result.batch.slice(7, 15)}
            </p>
          </div>
          {parseError && <p role="status">{parseError}</p>}
          <Button className="w-full" onClick={close} disabled={importing}>
            Done
          </Button>
          <Button
            variant="secondary"
            className="w-full"
            disabled={importing}
            onClick={() => (undo ? undoBatch() : setUndo(true))}
          >
            {undo ? 'Confirm removal of unchanged rows' : 'Undo this import'}
          </Button>
        </div>
      ) : review ? (
        <div className="space-y-4 text-sm">
          <fieldset disabled={importing || uncertain} className="min-w-0 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="plan-field">
                Owner
                <select
                  value={who}
                  onChange={(e) => {
                    setPerson(e.target.value)
                    resetChoices()
                  }}
                >
                  {OWNERS.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </label>
              <label className="plan-field">
                Payment method
                <select
                  value={method}
                  onChange={(e) => {
                    setMethod(e.target.value as PaymentMethod | '')
                    resetChoices()
                  }}
                >
                  <option value="">Unspecified</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option value={m.value} key={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-fg-secondary">
              {mode === 'pdf'
                ? 'BBVA credit card · Purchases only. Payments and credits stay out of income.'
                : 'Check positive and negative amounts. Exclude transfers and card credits.'}{' '}
              Possible duplicates start unchecked.
            </p>
            <div className="max-h-[38dvh] divide-y divide-border overflow-y-auto rounded-xl border border-border px-3">
              {decisions.map(({ row, reason }, i) => {
                const c = candidates[i]
                return (
                  <div key={i} className="py-2">
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        className="h-5 w-5 shrink-0 accent-primary"
                        checked={!!row && included(i)}
                        disabled={!row}
                        onChange={(e) => setSelected({ ...selected, [i]: e.target.checked })}
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {c.description || c.merchant || 'Unnamed'}
                        <span className="block text-xs text-fg-secondary">
                          {c.transaction_date}
                          {c.posted ? ' · Posted ' + c.posted : ''}
                        </span>
                      </span>
                      <strong data-money>{formatMoney(c.amount, { mode: 'precise' })}</strong>
                    </label>
                    {reason && <p className="py-1 text-xs text-warning">{reason}</p>}
                    {row && included(i) && (
                      <div className="mt-1 grid grid-cols-2 gap-2">
                        <select
                          aria-label={'Direction ' + (i + 1)}
                          className={selectClass}
                          value={row.type}
                          disabled={mode === 'pdf'}
                          onChange={(e) => {
                            setDirection({ ...direction, [i]: e.target.value as ImportRow['type'] })
                            setCategory((prev) => {
                              const copy = { ...prev }
                              delete copy[i]
                              return copy
                            })
                            setSelected((prev) => {
                              const copy = { ...prev }
                              delete copy[i]
                              return copy
                            })
                          }}
                        >
                          <option value="expense">Expense</option>
                          <option value="income">Income</option>
                        </select>
                        <select
                          aria-label={'Category ' + (i + 1)}
                          className={selectClass}
                          value={category[i] ?? row.category_id ?? ''}
                          onChange={(e) => setCategory({ ...category, [i]: e.target.value })}
                        >
                          {categories
                            .filter((k) => k.type === row.type || k.type === 'both')
                            .map((k) => (
                              <option key={k.id} value={k.id}>
                                {k.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {candidates.some((c) => c.type === 'card payment') && (
              <CardTransfers candidates={candidates} method={method} />
            )}
            <div aria-live="polite" data-money>
              Expenses {formatMoney(total, { mode: 'precise' })} · Income {formatMoney(income, { mode: 'precise' })}
            </div>
            <label className="plan-field">
              Expected new expenses · MXN (optional)
              <input type="number" step="0.01" min="0" value={expected} onChange={(e) => setExpected(e.target.value)} />
            </label>
            {mismatch && (
              <p role="alert" className="text-warning">
                Selected expenses differ from your total. Check the rows.
              </p>
            )}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  resetChoices()
                  if (mode === 'pdf') reset()
                  else setReview(false)
                }}
              >
                Back
              </Button>
              <Button
                className="flex-1"
                disabled={importing || uncertain || mismatch || !rows.length}
                onClick={runImport}
              >
                {importing ? 'Importing…' : 'Import ' + rows.length + ' of ' + candidates.length}
              </Button>
            </div>
          </fieldset>
          {parseError && (
            <p role="alert" className="text-warning">
              {parseError}
            </p>
          )}
        </div>
      ) : mode === 'csv' && csv ? (
        <div className="space-y-4">
          <p className="text-sm text-fg-secondary">
            Found <strong className="text-fg">{csv.rows.length}</strong> rows. Match your columns:
          </p>
          {CSV_FIELDS.map((field) => (
            <div key={field} className="flex items-center gap-3">
              <label htmlFor={`csv-${field}`} className="w-24 text-sm font-medium capitalize text-fg">
                {field}
                {field === 'date' || field === 'amount' ? ' *' : ''}
              </label>
              <select
                id={`csv-${field}`}
                value={csv.columnMap[field] || ''}
                onChange={(e) =>
                  setCsv((c) => c && { ...c, columnMap: { ...c.columnMap, [field]: e.target.value || undefined } })
                }
                className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface-2 px-3 text-base text-fg sm:text-sm"
              >
                <option value="">— skip —</option>
                {csv.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={reset}>
              Back
            </Button>
            <Button
              className="flex-1"
              disabled={importing || !csv.columnMap.date || !csv.columnMap.amount}
              onClick={() => setReview(true)}
            >
              Review rows
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-fg-secondary">
            Upload a <strong className="text-fg">BBVA PDF statement</strong> or a{' '}
            <strong className="text-fg">CSV</strong> from any bank. Review each match before saving. Files are parsed on
            this device.
          </p>
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border p-8 text-center transition-colors hover:border-primary">
            <Upload className="h-7 w-7 text-fg-secondary" aria-hidden="true" />
            <span className="text-sm font-semibold text-fg">Choose PDF or CSV</span>
            <span className="text-xs text-fg-tertiary">BBVA, Banorte and more</span>
            <input type="file" accept=".csv,.pdf" className="sr-only" onChange={handleFile} />
          </label>
          {parseError && (
            <p role="alert" className="text-sm text-negative">
              {parseError}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
