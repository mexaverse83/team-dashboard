import { summarizeCycle, bbvaCycleFor } from '@/lib/payment-methods'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildImportRows,
  pdfRowsToCandidates,
  reviewImport,
  csvRowsToCandidates,
  parseBbvaStatementText,
  parseCsvLine,
  parseCsvText,
  parseImportAmount,
  parseImportDate,
} from '@/lib/transaction-import'
import type { FinanceCategory } from '@/lib/finance-types'
import type { FinanceRule } from '@/lib/finance-rules'

const bbvaText = readFileSync(join(__dirname, '../fixtures/bbva-statement-redacted.txt'), 'utf8')

const categories = [
  { id: 'groc', name: 'Groceries', icon: '', color: '', type: 'expense', is_default: true, sort_order: 1 },
  { id: 'other', name: 'Other', icon: '', color: '', type: 'expense', is_default: true, sort_order: 2 },
  { id: 'other-inc', name: 'Other Income', icon: '', color: '', type: 'income', is_default: true, sort_order: 1 },
] as FinanceCategory[]

const hebRule = {
  id: 'r1',
  merchant_pattern: 'heb',
  match_mode: 'contains',
  amount_min: null,
  amount_max: null,
  owner: null,
  category_id: 'groc',
  tags: ['super'],
  priority: 1,
  is_active: true,
  learned: false,
  match_count: 0,
  last_matched_at: null,
  notes: null,
  created_at: '',
  updated_at: '',
} as FinanceRule

describe('BBVA statement text', () => {
  const rows = parseBbvaStatementText(bbvaText)

  it('extracts purchases and payments, skipping IVA/interest breakdown lines', () => {
    expect(rows.map((r) => r.description)).toEqual([
      'HEB VALLE ORIENTE',
      'OXXO GOMEZ MORIN',
      'PAGO TARJETA DE CREDITO',
      'FARMACIA SAN PABLO VITAMINAS PRENATALES',
      'SPOTIFY P1234',
    ])
  })

  it('uses the operation date, parses amounts and separates payments from money in', () => {
    expect(rows[0]).toEqual({
      date: '2026-09-12',
      posted: '2026-09-13',
      description: 'HEB VALLE ORIENTE',
      amount: 1302.4,
      type: 'expense',
      merchant: 'HEB VALLE ORIENTE',
    })
    expect(rows[2]).toMatchObject({ date: '2026-09-18', amount: 25000, type: 'card payment' })
    expect(rows[4].date).toBe('2026-10-03')
  })
})

describe('CSV parsing', () => {
  it('handles quoted commas and escaped quotes', () => {
    expect(parseCsvLine('2026-10-01,"Cafe ""La Rosa"", centro",-120.50')).toEqual([
      '2026-10-01',
      'Cafe "La Rosa", centro',
      '-120.50',
    ])
  })

  it('reads amounts with signs, parentheses and thousands separators', () => {
    expect(parseImportAmount('-1,234.50')).toEqual({ amount: 1234.5, isExpense: true })
    expect(parseImportAmount('(99.00)')).toEqual({ amount: 99, isExpense: true })
    expect(parseImportAmount('$14,000')).toEqual({ amount: 14000, isExpense: false })
  })

  it('reads Mexican DD/MM/YYYY dates and passes ISO through', () => {
    expect(parseImportDate('05/10/2026')).toBe('2026-10-05')
    expect(parseImportDate('2026/10/5')).toBe('2026-10-05')
    expect(parseImportDate('2026-10-05')).toBe('2026-10-05')
  })

  it('auto-maps Spanish bank headers', () => {
    const parsed = parseCsvText('Fecha,Concepto,Importe\n05/10/2026,HEB,-850.00\n06/10/2026,Nómina,30000')!
    expect(parsed.columnMap).toEqual({ date: 'Fecha', description: 'Concepto', amount: 'Importe' })
    expect(csvRowsToCandidates(parsed.rows, parsed.columnMap)).toEqual([
      { type: 'expense', amount: 850, merchant: null, description: 'HEB', transaction_date: '2026-10-05' },
      { type: 'income', amount: 30000, merchant: null, description: 'Nómina', transaction_date: '2026-10-06' },
    ])
  })
})

describe('buildImportRows', () => {
  it('applies rules, falls back to Other, and skips duplicates and invalid rows', () => {
    const { rows, skipped } = buildImportRows(
      [
        {
          type: 'expense',
          amount: 1302.4,
          merchant: 'HEB VALLE ORIENTE',
          description: null,
          transaction_date: '2026-09-12',
        },
        { type: 'expense', amount: 87.5, merchant: 'OXXO', description: null, transaction_date: '2026-09-14' },
        { type: 'income', amount: 25000, merchant: null, description: 'PAGO', transaction_date: '2026-09-18' },
        { type: 'expense', amount: 0, merchant: 'Zero', description: null, transaction_date: '2026-09-18' },
        { type: 'expense', amount: 199, merchant: 'Spotify', description: null, transaction_date: 'not a date' },
      ],
      {
        rules: [hebRule],
        categories,
        existing: [{ id: 'x', transaction_date: '2026-09-15', merchant: 'Oxxo', amount_mxn: 87.5 }],
        owner: 'Bernardo',
      },
    )
    expect(skipped).toBe(3)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      category_id: 'groc',
      tags: ['super'],
      owner: 'Bernardo',
      amount_mxn: 1302.4,
      currency: 'MXN',
    })
    expect(rows[1]).toMatchObject({ type: 'income', category_id: 'other-inc', tags: [] })
  })
})

describe('review before posting', () => {
  it('preserves ledger order, legacy fields and exact merchant spacing within the selected card and owner', () => {
    const row = { transaction_date: '2026-10-01', amount_mxn: 100, merchant: 'Market' }
    const item = { type: 'expense' as const, transaction_date: '2026-10-01', amount: 100, merchant: 'MARKET', description: null }
    const decisions = reviewImport([item, { ...item, merchant: 'Market ' }], {
      owner: 'Laura', method: 'bbva_infinite', categories, rules: [],
      existing: [
        { ...row, id: '1', owner: 'Bernardo' },
        { ...row, id: '2', payment_method: 'amex' },
        { ...row, id: '3', type: 'income' },
        { ...row, id: '4', amount_mxn: 101.01 },
        { ...row, id: '5', merchant: null, description: 'market', owner: 'laura', transaction_date: '2026-09-28', amount_mxn: 99 },
        { ...row, id: '6', type: 'expense' },
      ],
    })
    expect(decisions.map(d => d.reason)).toEqual(['Possible duplicate · 2026-09-28', ''])
  })

  it('extends the same batch in order, including flagged rows, without mixing income and expenses', () => {
    const item = { type: 'expense' as const, transaction_date: '2026-10-01', amount: 100, merchant: null, description: 'Market' }
    const decisions = reviewImport([
      item,
      { ...item, type: 'income' },
      { ...item, merchant: 'MARKET', transaction_date: '2026-10-04' },
      { ...item, transaction_date: '2026-10-07' },
    ], { owner: null, categories, rules: [], existing: [] })
    expect(decisions.map(d => d.reason)).toEqual(['', '', 'Possible duplicate · 2026-10-01', 'Possible duplicate · 2026-10-04'])
  })

  it('reconciles BBVA purchases without a false 25,000 paycheck', () => {
    const candidates = pdfRowsToCandidates(parseBbvaStatementText(bbvaText))
    const { rows, skipped } = buildImportRows(candidates, {
      owner: 'Laura',
      rules: [],
      categories,
      existing: [],
      method: 'bbva_infinite',
    })
    expect(rows.every((r) => r.type === 'expense')).toBe(true)
    expect(rows).toHaveLength(4)
    expect(skipped).toBe(1)
    expect(summarizeCycle(rows, bbvaCycleFor('2026-10-01'))).toMatchObject({ count: 4, total: 2341.9 })
    expect(summarizeCycle([{ ...rows[0], transaction_date: '2026-09-09' }], bbvaCycleFor('2026-09-09')).count).toBe(0)
    expect(bbvaCycleFor('2027-02-07').due).toBe('2027-02-28')
    expect(bbvaCycleFor('2028-02-07').due).toBe('2028-02-29')
  })
  it('holds bad dates, card payments, credits and likely repeats while respecting owners', () => {
    const item = pdfRowsToCandidates(parseBbvaStatementText(bbvaText))[0]
    const decisions = reviewImport(
      [
        item,
        item,
        { ...item, transaction_date: '2026-02-31' },
        { ...item, type: 'credit' },
        { ...item, description: 'Pago de tarjeta de crédito' },
      ],
      {
        owner: 'Bernardo',
        rules: [],
        categories,
        existing: [{ ...item, owner: 'laura', id: '1', amount_mxn: item.amount }],
      },
    )
    expect(decisions[0].reason).toBe('')
    expect(decisions[1].reason).toMatch(/duplicate/)
    expect(decisions.slice(2).every((d) => d.row === null)).toBe(true)
  })
})
