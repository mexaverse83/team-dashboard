// Run from the repository root, see docs/perf-statement-review.md.
import { createHash } from 'node:crypto'
import { addDaysKey } from '@/lib/dates'
import { reviewImport } from '@/lib/transaction-import'
import { SEED_CATEGORIES } from '../tests/fixtures/seed-finance'

const today = '2026-11-30'
const rules = Array.from({ length: 20 }, (_, i) => ({
  id: String(i), merchant_pattern: 'shop ' + i, category_id: 'cat-groc',
  is_active: true, match_mode: 'exact', priority: 20 - i, tags: [],
}))
const existing = Array.from({ length: 10000 }, (_, i) => ({
  id: String(i), transaction_date: addDaysKey(today, -Math.floor(i / 8)),
  merchant: 'Shop ' + (i % 8 === 0 ? 0 : i % 200), amount_mxn: 10 + i % 50,
  owner: i % 3 ? 'laura' : 'Bernardo', type: i % 19 ? 'expense' : 'income',
}))
const candidates = existing.slice(0, 200).map((tx, i) => ({
  transaction_date: tx.transaction_date, type: tx.type, merchant: tx.merchant.toUpperCase(),
  amount: tx.amount_mxn + (i % 2 ? 5 : 0), description: null,
}))
for (const [count, size] of [[0, 10000], [20, 500], [200, 10000]]) {
  const statement = candidates.slice(0, count)
  const options = { categories: SEED_CATEGORIES, rules, existing: existing.slice(0, size), owner: 'Laura' }
  const samples = []
  const sample = JSON.stringify(reviewImport(statement, options))
  for (let i = 0; i < 14; i++) {
    const start = performance.now()
    const result = reviewImport(statement, options)
    const elapsed = performance.now() - start
    if (i >= 3) samples.push(elapsed)
    if (JSON.stringify(result) !== sample) throw new Error('Unstable output')
  }
  samples.sort((a, b) => a - b)
  const hash = createHash('sha256').update(sample).digest('hex').slice(0, 12)
  console.log(count, 'candidates ×', size, 'rows', samples[5].toFixed(3), 'ms median', hash)
}
