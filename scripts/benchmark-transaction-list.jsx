// From the repository root, see docs/perf-transaction-list.md.
import { JSDOM } from 'jsdom'
import { createHash } from 'node:crypto'
import { addDaysKey } from '@/lib/dates'

const { window } = new JSDOM('<main></main>')
Object.assign(globalThis, { window, document: window.document })
const { createRoot } = require('react-dom/client')
const { flushSync } = require('react-dom')
const { TransactionList } = require('@/components/finance/transactions/transaction-list')
const container = document.querySelector('main')
const root = createRoot(container)
const rows = Array.from({ length: 500 }, (_, i) => ({
  id: String(i), transaction_date: addDaysKey('2026-11-30', -Math.floor(i / 4)),
  type: 'expense', merchant: 'Supermarket ' + i, amount_mxn: i + 10, owner: 'Laura',
  category: { name: 'Groceries', sort_order: 1 },
}))

const noop = () => {}
function draw(resetKey) {
  flushSync(() => root.render(<TransactionList transactions={rows} resetKey={resetKey} onDelete={noop} onEdit={noop} />))
}

async function swipe(element) {
  for (const [type, clientX] of [['touchstart', 100], ['touchmove', 20], ['touchend', 20]]) {
    const event = new window.Event(type, { bubbles: true })
    event.touches = [{ clientX, clientY: 0 }]
    flushSync(() => element.dispatchEvent(event))
    // React schedules continuous touchmove updates separately from discrete events.
    if (type === 'touchmove') {
      for (let tick = 0; tick < 100 && !element.parentElement.style.transform; tick++) {
        await new Promise(resolve => setImmediate(resolve))
      }
    }
  }
}

async function runBenchmark() {
  const more = []
  const swipes = []
  const digest = createHash('sha256')
  for (let run = 0; run < 4; run++) {
    draw(String(run))
    let clicks = 0
    const footer = container.lastElementChild.lastElementChild
    while (footer.querySelector('button')) {
      const button = footer.querySelector('button')
      const start = performance.now()
      flushSync(() => button.click())
      const elapsed = performance.now() - start
      if (++clicks >= 5 && run > 0) more.push(elapsed)
    }
    if (clicks !== 9 || container.querySelectorAll('.transaction-edit').length !== 500) throw new Error('Failed to load rows')
    const buttons = container.querySelectorAll('.transaction-edit')
    for (let i = 0; i < 8; i++) {
      const start = performance.now()
      await swipe(buttons[i])
      if (run > 0 && i > 0) swipes.push(performance.now() - start)
      if (buttons[i].closest('li').firstElementChild.tabIndex !== 0) throw new Error('Swipe did not open delete')
    }
    digest.update(container.innerHTML)
  }

  function median(samples) {
    return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(2)
  }
  console.log('Append 50 rows', median(more), 'ms median')
  console.log('Swipe at 500 rows', median(swipes), 'ms median')
  console.log('HTML digest', digest.digest('hex').slice(0, 12))
  root.unmount()
  window.close()
}
runBenchmark()
