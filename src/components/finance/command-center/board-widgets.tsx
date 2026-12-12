'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Reorder, useDragControls } from 'framer-motion'
import { ArrowDown, ArrowUp, Columns2, GripVertical, MinusCircle, PlusCircle, RectangleHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { cn } from '@/lib/utils'

const names = {
  apartment: 'WEST apartment',
  spending: 'Household spending',
  mona: 'Mona’s take',
  activity: 'Recent activity',
  budgets: 'Budget watch',
  schedule: 'Next 14 days',
  west: 'WEST at delivery',
  baby: 'Baby plan',
  weekly: 'Weekly budget',
  coverage: 'Cash outlook',
  netWorth: 'Net worth',
  emergency: 'Emergency runway',
  planned: 'Planned spend',
  forecast: 'Cash flow forecast',
  education: 'Education fund',
  tagging: 'Baby expense review',
}
type Widget = keyof typeof names
type Layout = { order: Widget[]; wide: Widget[] }
const catalog = Object.keys(names) as Widget[]
const defaults: Layout = {
  order: ['apartment', 'spending', 'mona', 'activity', 'budgets', 'schedule', 'west', 'baby'],
  wide: ['forecast'],
}
const key = 'mona:board-widgets'

function readLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    if (!Array.isArray(saved?.order)) return defaults
    if (saved.version === 2 && saved.order.every((id: Widget) => catalog.includes(id)) && Array.isArray(saved.wide)) {
      return { order: [...new Set<Widget>(saved.order)], wide: catalog.filter(id => saved.wide.includes(id)) }
    }
    // The first editor kept hidden cards in the order and grouped both plans.
    const legacy = ['mona', 'activity', 'plans', 'budgets', 'schedule']
    if (Array.isArray(saved.hidden) && saved.order.length === legacy.length && legacy.every(id => saved.order.includes(id))) {
      const order: Widget[] = ['apartment', 'spending']
      for (const id of saved.order) {
        if (saved.hidden.includes(id)) continue
        if (id === 'plans') order.push('west', 'baby')
        else order.push(id)
      }
      return { ...defaults, order }
    }
  } catch { /* Storage may be unavailable. */ }
  return defaults
}

const control = 'grid size-11 shrink-0 place-items-center rounded-lg text-fg-secondary hover:bg-surface-2 hover:text-primary disabled:opacity-25'

function WidgetRow({ id, first, last, wide, move, resize, remove }: {
  id: Widget
  first: boolean
  last: boolean
  wide: boolean
  move: (direction: number) => void
  resize: () => void
  remove: () => void
}) {
  const controls = useDragControls()
  const label = names[id]
  const widthLabel = `Make ${label} ${wide ? 'half' : 'full'} width`
  return (
    <Reorder.Item value={id} dragListener={false} dragControls={controls} dragMomentum={false}
      whileDrag={{ scale: 1.02 }} className="relative flex min-h-14 items-center rounded-xl border border-border bg-surface">
      <span aria-hidden="true" className={cn(control, 'touch-none cursor-grab select-none active:cursor-grabbing')}
        onPointerDown={event => controls.start(event)}>
        <GripVertical className="size-5" />
      </span>
      <span className="min-w-0 flex-1 text-sm font-medium">{label}</span>
      <button type="button" aria-label={widthLabel} title={widthLabel} onClick={resize} className={cn(control, 'hidden lg:grid')}>
        {wide ? <Columns2 className="size-4" /> : <RectangleHorizontal className="size-4" />}
      </button>
      <button type="button" aria-label={`Move ${label} up`} disabled={first} onClick={() => move(-1)} className={control}>
        <ArrowUp className="size-4" />
      </button>
      <button type="button" aria-label={`Move ${label} down`} disabled={last} onClick={() => move(1)} className={control}>
        <ArrowDown className="size-4" />
      </button>
      <button type="button" aria-label={`Hide ${label}`} onClick={remove} className={cn(control, 'hover:text-negative')}>
        <MinusCircle className="size-5" />
      </button>
    </Reorder.Item>
  )
}

export function DashboardWidgets({ widgets, open, onClose }: {
  widgets: Partial<Record<Widget, ReactNode>>
  open: boolean
  onClose: () => void
}) {
  const addList = useRef<HTMLHeadingElement>(null)
  const [layout, setLayout] = useState(readLayout)
  const [localOnly, setLocalOnly] = useState(false)
  const { order, wide } = layout
  const available = (id: Widget) => widgets[id] != null
  const visible = order.filter(available)
  const hidden = catalog.filter(id => available(id) && !order.includes(id))

  function save(next: Layout) {
    setLayout(next)
    try {
      localStorage.setItem(key, JSON.stringify({ version: 2, ...next }))
      setLocalOnly(false)
    } catch { setLocalOnly(true) }
  }

  // Keep the position of a temporarily unavailable plan across a reorder.
  function reorder(next: Widget[]) {
    let i = 0
    save({ order: order.map(id => available(id) ? next[i++] : id), wide })
  }

  function move(from: number, to: number) {
    const next = visible.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    reorder(next)
  }

  return (
    <section aria-label="Dashboard widgets">
      <Modal open={open} onClose={onClose} title="Customize Today" className="overflow-hidden sm:max-w-lg"
        footer={<div className="flex items-center justify-between gap-3">
          <Button variant="ghost" onClick={() => save(defaults)}>Reset layout</Button>
          <Button className="min-w-24" onClick={onClose}>Done</Button>
        </div>}>
        <p className="text-sm leading-relaxed text-fg-secondary">
          Drag to reorder or use the arrows. Tap minus to hide. <span className="hidden lg:inline">Use the rectangle to change the width. </span>
          {localOnly ? 'Storage is unavailable. Changes last until you reload.' : 'Changes save on this device.'}
        </p>
        <div className="mb-1 mt-2 flex min-h-11 items-center justify-between">
          <h3 className="font-semibold">My widgets ({visible.length})</h3>
          {!!hidden.length && (
            <button type="button" className="flex min-h-11 items-center gap-1 text-sm font-medium text-primary"
              onClick={() => {
                addList.current?.focus()
                addList.current?.scrollIntoView({ block: 'start' })
              }}>
              Add widgets <ArrowDown className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <Reorder.Group axis="y" values={visible} onReorder={reorder} className="space-y-2">
          {visible.map((id, index) => (
            <WidgetRow key={id} id={id} first={index === 0} last={index === visible.length - 1} wide={wide.includes(id)}
              move={direction => move(index, index + direction)}
              resize={() => save({ order, wide: wide.includes(id) ? wide.filter(other => other !== id) : [...wide, id] })}
              remove={() => save({ order: order.filter(other => other !== id), wide })} />
          ))}
        </Reorder.Group>
        {!visible.length && <p className="text-sm text-fg-secondary">Add a widget below or reset your layout.</p>}
        {!!hidden.length && (
          <>
            <h3 ref={addList} tabIndex={-1} className="mb-2 mt-6 scroll-mt-4 font-semibold">Available widgets</h3>
            {hidden.map(id => (
              <button type="button" key={id} aria-label={`Add ${names[id]}`} onClick={() => save({ order: [...order, id], wide })}
                className="flex min-h-12 w-full items-center gap-3 border-t border-border px-2 text-sm font-medium hover:bg-surface-2">
                <PlusCircle className="size-5 text-primary" />{names[id]}
              </button>
            ))}
          </>
        )}
      </Modal>
      {!visible.length && <p className="rounded-xl border border-border bg-surface p-5 text-sm">Choose Customize to add widgets to Today.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {visible.map(id => (
          <div data-widget={id} key={id} className={cn('min-w-0 [&>*]:h-full', wide.includes(id) && 'lg:col-span-2')}>
            {widgets[id]}
          </div>
        ))}
      </div>
    </section>
  )
}
