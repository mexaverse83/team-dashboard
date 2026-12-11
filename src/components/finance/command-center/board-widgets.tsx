'use client'

import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react'
import { useThemePreference } from '@/components/ui/theme-toggle'

const names = {
  mona: 'Mona’s take',
  plans: 'Family and WEST',
  activity: 'Recent activity',
  budgets: 'Budget watch',
  schedule: 'Next 14 days',
}
type Widget = keyof typeof names
type Widgets = Record<Widget, ReactNode>
const defaults = Object.keys(names) as Widget[]
const key = 'mona:board-widgets'

function readLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    if (Array.isArray(saved?.order) && saved.order.length === defaults.length &&
        defaults.every(id => saved.order.includes(id)) && Array.isArray(saved.hidden)) {
      return { order: saved.order as Widget[], hidden: defaults.filter(id => saved.hidden.includes(id)) }
    }
  } catch { /* Storage may be unavailable. */ }
  return { order: defaults, hidden: [] as Widget[] }
}

function CustomWidgets({ widgets }: { widgets: Widgets }) {
  const [layout, setLayout] = useState(readLayout)
  const { order, hidden } = layout
  function save(next: typeof layout) {
    setLayout(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Keep this session's layout. */ }
  }
  function move(from: number, to: number) {
    const next = order.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    save({ order: next, hidden })
  }

  return (
    <section aria-label="Dashboard widgets" className="space-y-3">
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2">
          <span className="text-lg font-semibold">My dashboard</span>
          <span className="flex items-center gap-2 text-sm font-medium text-primary">
            <SlidersHorizontal className="size-4" aria-hidden="true" />Customize
          </span>
        </summary>
        <div className="rounded-xl border border-border bg-surface px-4 py-2 text-sm">
          <div className="flex items-center justify-between gap-3 text-label text-fg-secondary">
            <p>Choose and arrange widgets on this device.</p>
            <button type="button" className="min-h-11 text-primary" onClick={() => save({ order: defaults, hidden: [] })}>Reset</button>
          </div>
          {order.map((id, i) => (
            <div className="flex items-center border-t border-border" key={id}>
              <label className="flex min-h-11 flex-1 items-center gap-2">
                <input type="checkbox" className="size-4 accent-primary" checked={!hidden.includes(id)}
                  onChange={e => save({ order, hidden: e.target.checked ? hidden.filter(x => x !== id) : [...hidden, id] })} />
                {names[id]}
              </label>
              <button type="button" aria-label={'Move ' + names[id] + ' up'} disabled={!i} onClick={() => move(i, i - 1)}
                className="grid size-11 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-4" /></button>
              <button type="button" aria-label={'Move ' + names[id] + ' down'} disabled={i === order.length - 1} onClick={() => move(i, i + 1)}
                className="grid size-11 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-4" /></button>
            </div>
          ))}
        </div>
      </details>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {order.filter(id => !hidden.includes(id)).map(id => (
          <div key={id} className="min-w-0 lg:last:odd:col-span-2">{widgets[id]}</div>
        ))}
      </div>
    </section>
  )
}

/** Spending, cash coverage and alerts always stay above the optional widgets. */
export function DashboardWidgets(widgets: Widgets) {
  const [theme] = useThemePreference()
  if (theme === 'board') return <CustomWidgets widgets={widgets} />
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start lg:gap-5">
      <div className="contents lg:flex lg:flex-col lg:gap-5">
        <div className="order-3">{widgets.mona}</div>
        <div className="order-7">{widgets.activity}</div>
      </div>
      <div className="contents lg:flex lg:flex-col lg:gap-5">
        <div className="order-4">{widgets.plans}</div>
        <div className="order-5">{widgets.budgets}</div>
        <div className="order-6">{widgets.schedule}</div>
      </div>
    </div>
  )
}
