'use client'
import Link from 'next/link'
import { useState } from 'react'
import { Page, PageHeader } from '@/components/ui/page'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/error-state'
import { useFinanceData } from '@/hooks/use-finance-data'
import { fetchLatestNetWorth, netWorthRows } from '@/lib/net-worth-rows'
import { projectCapital } from '@/lib/household-plan'
import { formatDateShort, formatMoney } from '@/lib/format'
import { useRefreshReport } from '../command-center/use-refresh-report'

function Horizon() {
  const [inputs, set] = useState([0, 0, 3, 20, 1000000])
  const [start, monthly, rate, years, target] = inputs
  const fields = ['Starting capital', 'Monthly contribution', 'Real return % / year', 'Years', 'Independence target']
  const limits = [1e11, 1e9, 50, 60, 1e12]
  const valid =
    inputs.every((v, i) => Number.isFinite(v) && v >= [0, 0, -50, 1, 1][i] && v <= limits[i]) && Number.isInteger(years)
  const projection = valid ? projectCapital(start, monthly, rate, years, target) : null
  return (
    <Card>
      <CardHeader
        title="Financial independence"
        description="Explore a target in today’s pesos. Choose the capital you would actually use, excluding protected and unavailable assets."
      />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        {fields.map((label, i) => (
          <label key={label} className="plan-field">
            {label}
            <input
              type="number"
              step={i === 3 ? 1 : 0.01}
              value={Number.isFinite(inputs[i]) ? inputs[i] : ''}
              onChange={(e) => set(inputs.map((v, j) => (j === i ? e.target.valueAsNumber : v)))}
            />
          </label>
        ))}
      </div>
      {projection && (start > 0 || monthly > 0) ? (
        <div className="mt-6 grid items-center gap-4 lg:grid-cols-2">
          <div
            className="flex h-36 items-end gap-1"
            role="img"
            aria-label="Estimated capital over time, with annual figures below"
            data-money
          >
            {projection.annual.map((v, i) => (
              <div
                key={i}
                title={'Year ' + i + ' · ' + formatMoney(v)}
                className="flex-1 rounded-t bg-primary"
                style={{ height: Math.max(1, (v / Math.max(...projection.annual, 1)) * 100) + '%' }}
              />
            ))}
          </div>
          <div>
            <p className="text-sm text-fg-secondary">Estimated capital after {years} years</p>
            <strong className="num-metric text-3xl" data-money>
              {formatMoney(projection.value)}
            </strong>
            <div className="plan-row">
              <span>New deposits</span>
              <span data-money>{formatMoney(projection.contributions)}</span>
            </div>
            <div className="plan-row">
              <span>Real growth</span>
              <span data-money>{formatMoney(projection.growth)}</span>
            </div>
            <p className="text-sm text-primary">
              {projection.reached === null
                ? 'Below target throughout'
                : projection.reached === 0
                  ? 'Target met at start'
                  : 'First reaches target in month ' + projection.reached}
            </p>
          </div>
          <details>
            <summary className="cursor-pointer text-sm">Annual estimates</summary>
            {projection.annual.map((v, i) => (
              <div key={i} className="plan-row">
                <span>Year {i}</span>
                <span data-money>{formatMoney(v)}</span>
              </div>
            ))}
          </details>
        </div>
      ) : projection ? (
        <p className="mt-4 rounded-xl bg-surface-2 p-3 text-sm">
          Enter starting capital or a monthly contribution to see your projection.
        </p>
      ) : (
        <p role="alert">Enter valid amounts, a real return from −50% to 50% and a horizon of 1–60 years.</p>
      )}
      <p className="mt-3 text-label text-fg-secondary">
        Illustration with a constant inflation-adjusted return and monthly deposits. Taxes, fees and withdrawals are
        excluded.
      </p>
    </Card>
  )
}

export function Wealth() {
  const q = useFinanceData('wealth:snapshot', fetchLatestNetWorth)
  useRefreshReport([q])
  const s = q.data
  const rows = s ? netWorthRows(s) : []
  return (
    <Page>
      <PageHeader
        title="Wealth"
        description="Household assets and liabilities · MXN"
        actions={
          <Button asChild>
            <Link href="/finance/investments">Investments →</Link>
          </Button>
        }
      />
      <Link className="text-sm font-semibold text-primary" href="/finance/decisions">Compare WEST loans, education and retirement →</Link>
      {q.error && (
        <ErrorState
          title="Balance sheet unavailable"
          body="Any previous snapshot shown may be stale."
          onRetry={() => void q.refresh()}
        />
      )}
      {q.loading && <div className="h-48 animate-pulse rounded-2xl bg-surface" />}
      {s === null && <Card>No snapshot yet. Check scheduled jobs in Settings.</Card>}
      {s && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card className="spend-hero">
            <p className="text-sm">Tracked net worth · {formatDateShort(s.snapshot_date, { withYear: true })}</p>
            <p className="num-metric my-3 break-all text-4xl font-semibold" data-money>
              {formatMoney(s.net_worth)}
            </p>
            <Link className="plan-row" href="/finance/investments">
              <span>Tracked assets</span>
              <span data-money>{formatMoney(s.total_assets)}</span>
            </Link>
            <Link className="plan-row" href="/finance/debt">
              <span>Less debt and MSI</span>
              <span data-money>{formatMoney(s.total_liabilities)}</span>
            </Link>
            <p className="mt-3 text-label text-fg-secondary">
              Partial balance sheet. Cash covers the emergency fund only. Checking balances and unrecorded card debt are
              excluded.
            </p>
            <div className="mt-5 flex flex-wrap gap-4 text-sm text-primary">
              <Link href="/finance/reports#investments">History →</Link>
              <Link href="/finance/installments">MSI →</Link>
              <Link href="/finance/investments?tab=Real%20Estate">WEST →</Link>
            </div>
          </Card>
          <Card>
            <CardHeader title="Asset mix" />
            <div className="mb-4 flex h-3 gap-1 overflow-hidden rounded-full" data-money>
              {rows.map((r) => (
                <div key={r.key} style={{ flex: Math.max(r.value, 0), background: r.color }} />
              ))}
            </div>
            {rows.map((r) => (
              <div key={r.key} className="plan-row">
                <span className="flex items-center gap-3">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                  <span>
                    {r.label}
                    <span className="block text-xs text-fg-tertiary">{r.note}</span>
                  </span>
                </span>
                <span data-money>{formatMoney(r.value)}</span>
              </div>
            ))}
          </Card>
        </div>
      )}
      <Horizon />
    </Page>
  )
}
