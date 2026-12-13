'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { WolffAvatar } from '@/components/brand-logo'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useFinanceData } from '@/hooks/use-finance-data'
import { MiniMarkdown } from '@/lib/mini-markdown'
import { payoffId } from '@/lib/west-payoff'
import { readFinance } from './use-plan'

type Message = { id: string; reply_to?: string; role: string; content: string; status: string }
const question =
  'Review our October 2027 WEST payoff. Predict our cash after costs and how much we can put toward WEST without relying on future gains. Give us one recommendation. If borrowing, show the MXN amount, term and monthly payment. Use our latest wealth, GBM performance and the latest Banxico rates. What could change your answer, and what should we do next?'

export function PayoffReview({ disabled }: { disabled: boolean }) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [request, setRequest] = useState<string | null>(null)
  const [expired, setExpired] = useState(false)
  const { data, refresh, refreshing } = useFinanceData(
    request && 'apartment:review:' + request,
    readFinance<{ messages: Message[] }>('wolff-chat?limit=50'),
  )
  const reply = request && data?.messages?.find((m) => m.role === 'wolff' && m.reply_to === request)
  const rejected = data?.messages?.some((m) => m.id === request && m.status === 'failed')
  const waiting = !!request && !reply && !rejected && !expired
  useEffect(() => {
    if (!waiting) return
    const timeout = window.setTimeout(() => setExpired(true), 270000)
    return () => window.clearTimeout(timeout)
  }, [waiting])
  useEffect(() => {
    if (!waiting || refreshing) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 4000)
    return () => window.clearInterval(timer)
  }, [waiting, refreshing, refresh])
  async function ask() {
    if (pending || waiting || disabled) return
    setFailed(false)
    setPending(true)
    setExpired(false)
    setRequest(null)
    try {
      const res = await fetch('/api/finance/wolff-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: question, asked_by: payoffId }),
      })
      if (!res.ok) throw new Error()
      const result = await res.json()
      if (!result.message?.id) throw new Error()
      setRequest(result.message.id)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <WolffAvatar className="h-11 w-11" />
          <div>
            <h2 className="font-semibold">Mona’s second look</h2>
            <p className="text-sm text-fg-secondary">
              {disabled
                ? 'Save or discard edits before asking.'
                : 'Uses your saved figures and replies here and in shared chat.'}
            </p>
          </div>
        </div>
        <Button className="min-h-11" onClick={ask} disabled={pending || waiting || disabled}>
          {pending || waiting ? 'Reviewing…' : reply ? 'Review again' : 'Ask Mona to review'}
        </Button>
      </div>
      <div aria-live="polite" className="text-sm leading-6">
        {waiting && 'Mona is checking the payoff against your household budget.'}
        {reply && !disabled && <MiniMarkdown text={reply.content} />}
        {(failed || rejected) && <p role="alert">Couldn’t confirm a reply. Check shared chat before trying again.</p>}
        {expired && !reply && <p>Still waiting for Mona. The answer will appear in shared chat.</p>}
        {(request || failed) && (
          <Link href="/finance/ask" className="inline-flex min-h-11 items-center font-semibold text-primary">
            Continue in Ask Mona →
          </Link>
        )}
      </div>
    </Card>
  )
}
