// Bank-statement import: CSV and BBVA PDF text → transaction rows (CH-08, CH-17).
// Pure functions; the ImportDialog does the file reading and the inserts.
import { applyRules, detectDuplicates, type FinanceRule } from './finance-rules'
import { ownersEqual } from './owners'
import { isValidDateKey } from './dates'
import type { PaymentMethod } from './payment-methods'
import type { FinanceCategory } from './finance-types'

export function isCardPayment(label: string) {
  const normalized = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return /\b(?:pago (?:a |de |mi |su |a mi |a su )?(?:tarjeta|tdc|t\.c\.)|su pago|gracias por su pago|credit card payment|payment received)\b/i.test(
    normalized,
  )
}

type Movement = 'expense' | 'income' | 'card payment' | 'credit'
export interface ParsedTransaction {
  posted?: string
  date: string // YYYY-MM-DD
  description: string
  amount: number // always positive
  type: Movement
  merchant: string | null
}

export function parseCsvLine(line: string): string[] {
  const values: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    const next = line[i + 1]

    if (char === '"' && inQuotes && next === '"') {
      current += '"'
      i++
    } else if (char === '"') {
      inQuotes = !inQuotes
    } else if (char === ',' && !inQuotes) {
      values.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }

  values.push(current.trim())
  return values.map((v) => v.replace(/^"|"$/g, ''))
}

export function parseImportAmount(value: string): { amount: number; isExpense: boolean } {
  const raw = value.trim()
  const isParenthesized = raw.startsWith('(') && raw.endsWith(')')
  const normalized = raw.replace(/[,$\s]/g, '').replace(/[()]/g, '')
  const parsed = /^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(normalized) ? Number(normalized) : 0
  const amount = Math.abs(Number.isFinite(parsed) ? parsed : 0)
  return { amount, isExpense: isParenthesized || raw.includes('-') || parsed < 0 }
}

/** Mexican bank exports are DD/MM/YYYY; ISO and YYYY/MM/DD pass through. */
export function parseImportDate(value: string): string {
  const raw = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const parts = raw.split(/[/-]/).map((p) => p.trim())
  if (parts.length !== 3) return raw

  if (parts[0].length === 4) {
    const [y, m, d] = parts
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }

  const [day, month, y] = parts
  if (y.length !== 4) return raw
  return `${y}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

export type CsvField = 'date' | 'amount' | 'description' | 'merchant'

export interface ParsedCsv {
  headers: string[]
  rows: Record<string, string>[]
  columnMap: Partial<Record<CsvField, string>>
}

const COLUMN_HINTS: Record<CsvField, string[]> = {
  date: ['date', 'fecha'],
  amount: ['amount', 'monto', 'cargo', 'importe'],
  description: ['description', 'descripcion', 'concepto'],
  merchant: ['merchant', 'comercio'],
}

/** Parse CSV text and guess which columns hold date/amount/description/merchant. */
export function parseCsvText(text: string): ParsedCsv | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length < 2) return null
  const headers = parseCsvLine(lines[0])
  const rows = lines.slice(1).map((line) => {
    const vals = parseCsvLine(line)
    const row: Record<string, string> = {}
    headers.forEach((h, i) => {
      row[h] = vals[i] || ''
    })
    return row
  })
  const lower = headers.map((h) => h.toLowerCase())
  const columnMap: ParsedCsv['columnMap'] = {}
  for (const field of Object.keys(COLUMN_HINTS) as CsvField[]) {
    const index = lower.findIndex((h) => COLUMN_HINTS[field].some((hint) => h.includes(hint)))
    if (index >= 0) columnMap[field] = headers[index]
  }
  return { headers, rows, columnMap }
}

const MES: Record<string, string> = {
  ene: '01',
  feb: '02',
  mar: '03',
  abr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  ago: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dic: '12',
}

/**
 * Extract transactions from raw BBVA statement text. Lines look like
 * `DD-mmm-YYYY  DD-mmm-YYYY  DESCRIPTION  +/- $X,XXX.XX` (operation date, charge date).
 * Charges are expenses; card repayments and credits are held outside income.
 */
export function parseBbvaStatementText(text: string): ParsedTransaction[] {
  const results: ParsedTransaction[] = []
  const datePattern = '(\\d{2})-(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)-(\\d{4})'
  const amountPattern = '([+-])\\s*\\$\\s*([\\d,]+\\.\\d{2})'
  const txRegex = new RegExp(datePattern + '\\s+' + datePattern + '\\s+(.+?)\\s+' + amountPattern, 'gi')

  let match
  while ((match = txRegex.exec(text)) !== null) {
    const [, opDay, opMon, opYear, postDay, postMon, postYear, description, sign, rawAmount] = match
    // Payment breakdown lines (IVA, Interes, Comisiones, Capital) are not purchases.
    if (/^(IVA|Interes|Comisiones|Capital)/i.test(description.trim())) continue
    const month = MES[opMon.toLowerCase()]
    if (!month) continue
    const cleanDesc = description
      .replace(/;\s*Tarjeta Digital \*+\d+/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
    results.push({
      date: `${opYear}-${month}-${opDay}`,
      posted: [postYear, MES[postMon.toLowerCase()], postDay].join('-'),
      description: cleanDesc,
      amount: parseFloat(rawAmount.replace(/,/g, '')),
      type: isCardPayment(cleanDesc) ? 'card payment' : sign === '-' ? 'credit' : 'expense',
      merchant: cleanDesc.split(/\s{2,}/)[0] || cleanDesc,
    })
  }
  return results
}

export interface ImportCandidate {
  posted?: string
  type: Movement
  amount: number
  merchant: string | null
  description: string | null
  transaction_date: string
}

export interface ImportRow extends Omit<ImportCandidate, 'type' | 'posted'> {
  type: 'income' | 'expense'
  payment_method: PaymentMethod | null
  currency: 'MXN'
  amount_mxn: number
  category_id: string | undefined
  tags: string[]
  is_recurring: false
  owner: string | null
}

export interface ExistingForDedupe {
  owner?: string | null
  type?: string
  payment_method?: string | null
  id: string
  transaction_date: string
  merchant?: string | null
  description?: string | null
  amount_mxn: number
}

export function csvRowsToCandidates(
  rows: Record<string, string>[],
  columnMap: ParsedCsv['columnMap'],
): ImportCandidate[] {
  if (!columnMap.date || !columnMap.amount) return []
  return rows.map((row) => {
    const { amount, isExpense } = parseImportAmount(row[columnMap.amount!] || '0')
    return {
      type: isCardPayment([row[columnMap.merchant || ''], row[columnMap.description || '']].join(' '))
        ? 'card payment'
        : /cargo|debit/i.test(columnMap.amount!) || isExpense
          ? 'expense'
          : 'income',
      amount,
      merchant: columnMap.merchant ? row[columnMap.merchant] || null : null,
      description: columnMap.description ? row[columnMap.description] || null : null,
      transaction_date: parseImportDate(row[columnMap.date!] || ''),
    }
  })
}

export function pdfRowsToCandidates(rows: ParsedTransaction[]): ImportCandidate[] {
  return rows.map((row) => ({
    type: row.type,
    posted: row.posted,
    amount: row.amount,
    merchant: row.merchant,
    description: row.description,
    transaction_date: row.date,
  }))
}

interface ImportOptions {
  rules: FinanceRule[]
  categories: FinanceCategory[]
  existing: ExistingForDedupe[]
  owner: string | null
  method?: PaymentMethod | null
}
export interface ImportDecision {
  row: ImportRow | null
  reason: string
}

export function reviewImport(
  candidates: ImportCandidate[],
  { rules, categories, existing, owner, method = null }: ImportOptions,
): ImportDecision[] {
  if (!candidates.length) return []
  // Keep the ledger's order within each merchant because review shows the
  // first matching date. As in detectDuplicates, ignore case but keep spaces.
  const byMerchant = new Map<string, ExistingForDedupe[]>()
  for (const c of candidates) {
    const label = c.merchant || c.description
    if (label) byMerchant.set(label.toLowerCase(), [])
  }
  for (const t of existing) {
    const label = t.merchant || t.description
    const history = label && byMerchant.get(label.toLowerCase())
    if (!history) continue
    if (owner && t.owner && !ownersEqual(owner, t.owner)) continue
    if (method && t.payment_method && method !== t.payment_method) continue
    history.push(t.merchant ? t : { ...t, merchant: label })
  }
  return candidates.map((c, i) => {
    if (
      !(c.amount > 0) ||
      !Number.isFinite(c.amount) ||
      c.amount >= 1e10 ||
      !isValidDateKey(c.transaction_date) ||
      (c.posted && !isValidDateKey(c.posted))
    )
      return { row: null, reason: 'Invalid date or amount' }
    const label = c.merchant || c.description
    if (c.type === 'card payment' || isCardPayment([c.merchant, c.description].join(' ')))
      return { row: null, reason: 'Card payment · transfer only' }
    if (
      c.type === 'credit' ||
      /\b(?:reembolso|devoluci[oó]n|refund|cashback|bonificaci[oó]n)\b/i.test([c.merchant, c.description].join(' '))
    )
      return { row: null, reason: 'Card credit · reconcile separately' }
    const history = (label && byMerchant.get(label.toLowerCase())) || []
    const duplicates = detectDuplicates(
      { transaction_date: c.transaction_date, merchant: label, amount_mxn: c.amount },
      history.filter((t) => !t.type || t.type === c.type),
    )
    history.push({
      id: 'batch-' + i,
      transaction_date: c.transaction_date,
      merchant: label,
      amount_mxn: c.amount,
      type: c.type,
    })
    const rule = applyRules(rules, { merchant: label, amount_mxn: c.amount, owner })
    const choices = categories.filter((cat) => cat.type === c.type || cat.type === 'both')
    const category =
      choices.find((cat) => cat.id === rule?.category_id) ??
      choices.find((cat) => cat.name === (c.type === 'expense' ? 'Other' : 'Other Income')) ??
      choices[0]
    const tags = (rule?.tags || []).filter((tag) => !tag.startsWith('posted:') && !tag.startsWith('import:'))
    if (c.posted) tags.push('posted:' + c.posted)
    return {
      reason: duplicates.length
        ? 'Possible duplicate · ' + duplicates[0].date
        : !label
          ? 'Missing merchant'
          : c.type === 'income' && (method === 'bbva_infinite' || method === 'amex')
            ? 'Verify card credit before counting as income'
            : '',
      row: {
        type: c.type,
        amount: c.amount,
        merchant: c.merchant,
        description: c.description,
        transaction_date: c.transaction_date,
        currency: 'MXN',
        amount_mxn: c.amount,
        category_id: category?.id,
        tags,
        payment_method: method,
        is_recurring: false,
        owner: owner || null,
      },
    }
  })
}

export function buildImportRows(candidates: ImportCandidate[], options: ImportOptions) {
  const rows = reviewImport(candidates, options).flatMap((d) => (d.row && !d.reason ? [d.row] : []))
  return { rows, skipped: candidates.length - rows.length }
}
