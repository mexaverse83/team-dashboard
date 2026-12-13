// Run from the repository root using the command in docs/perf-calendar.md.
import { createHash } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { StockHistory } from '@/components/finance/stocks/stock-history'
import { CalendarGrid } from '@/components/finance/planner/calendar-grid'
import { groupByDay } from '@/components/finance/transactions/day-groups'
import { addDaysKey, mexicoCityToday } from '@/lib/dates'

const now = new Date(2027, 0, 18, 12)
const today = '2027-01-18'
const series = Array.from({ length: 90 }, (_, i) => ({
  date: addDaysKey(today, i), net: 100, running_balance: 100 * i,
}))
const stocks = Array.from({ length: 100 }, (_, i) => ({
  id: String(i), transaction_date: addDaysKey(today, -i), ticker: 'TEST', owner: 'Laura',
  type: 'buy', price_currency: 'USD', shares: 5.12345678, total: 1234.56, price: 240, commission: 0,
}))
const ledger = Array.from({ length: 1000 }, (_, i) => ({
  transaction_date: addDaysKey(today, -Math.floor(i / 4)), type: 'expense', amount_mxn: 10,
}))

function measure(name, run) {
  const reference = run()
  const samples = []
  for (let i = 0; i < 26; i++) {
    const start = performance.now()
    const result = run()
    const time = performance.now() - start
    if (result !== reference) throw new Error('Unstable output for ' + name)
    if (i >= 5) samples.push(time)
  }
  samples.sort((a, b) => a - b)
  const hash = createHash('sha256').update(reference).digest('hex').slice(0, 12)
  console.log(name, samples[10].toFixed(3), 'ms median', hash)
}

measure('Payment calendar', () => renderToStaticMarkup(<CalendarGrid today={today} series={series} entries={[]} events={[]} />))
measure('Stock history', () => renderToStaticMarkup(<StockHistory transactions={stocks} />))
measure('Transaction groups', () => JSON.stringify(groupByDay(ledger, now)))
measure('Household clock ×90', () => series.map((_, i) => mexicoCityToday(new Date(now.getTime() + i * 86400000))).join())
