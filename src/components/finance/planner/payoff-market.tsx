import Link from 'next/link'
import { Card, CardHeader } from '@/components/ui/card'
import { banxicoTable, archivedRates } from '@/lib/mortgage-rates'
import { mexicoSources, type HouseholdBase } from '@/lib/family-decision'
import type { PayoffPlan } from '@/lib/west-payoff'
import { formatDateShort, formatDelta, formatMoney, formatMonthLong, formatMonthShort, formatPct } from '@/lib/format'

const money = (n: number) => <span data-money>{formatMoney(n)}</span>
const pct = (n: number) => formatPct(n, { decimals: 2 })

export function PayoffMarketCard({ result: q, base }: { result: PayoffPlan; base: HouseholdBase }) {
  const history = q.market?.history ?? []
  const latest = history.at(-1)
  const previous = history.at(-2)
  const rates = q.market?.rates ?? archivedRates
  const rateSource = rates.source === 'archive' ? mexicoSources.banxico : banxicoTable
  const growth = q.growthScenario
  const net = q.market?.gbmNet
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Your wealth this month"
          description={
            latest
              ? 'Snapshot · ' + formatDateShort(latest.day, { withYear: true })
              : 'Net worth unavailable · using WEST balances'
          }
        />
        {latest && (
          <div className="plan-row">
            <span>Household net worth</span>
            {money(latest.netWorth)}
          </div>
        )}
        {previous && q.wealthDelta != null && (
          <div className="plan-row">
            <span>Change since {formatDateShort(previous.day)}</span>
            <span data-money>{formatDelta(q.wealthDelta, { mode: 'full' })}</span>
          </div>
        )}
        <div className="plan-row">
          <span>GBM estimate today</span>
          {money(base.defaults.liquid)}
        </div>
        {q.loanShare != null && (
          <div className="plan-row">
            <span>Loan as a share of net worth</span>
            <span data-money>{formatPct(q.loanShare, { ratio: true, decimals: 1 })}</span>
          </div>
        )}
        <p className="mt-2 text-sm leading-6 text-fg-secondary">
          The plan updates with GBM, spending and payments. Home equity, retirement and unsold investments stay outside
          the cash calculation.
        </p>
        {net != null && growth && (
          <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm leading-6">
            If GBM keeps earning its recorded {pct(net * 100)} net annual rate, the cash set aside could grow by{' '}
            {money(growth.growth)} before October, before any further tax.{' '}
            {growth.action === 'cash' ? (
              'That could remove the need for a loan.'
            ) : growth.loan ? (
              <>
                The estimated loan would be {money(growth.loan)} over {growth.years} years.
              </>
            ) : (
              'Even then the plan would fall short.'
            )}{' '}
            The recommendation excludes those future gains.
          </p>
        )}
        {history.length > 0 && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer py-3 font-medium text-primary">Monthly balances</summary>
            <div className="grid grid-cols-[auto_1fr_1fr] gap-x-2 gap-y-3 text-right text-xs">
              <span className="text-left">As of</span>
              <span>Fixed income</span>
              <span>Net worth</span>
              {history.map((row) => (
                <div className="contents" key={row.day}>
                  <span className="text-left">{formatDateShort(row.day)}</span>
                  <span data-money>{formatMoney(row.fixed)}</span>
                  {money(row.netWorth)}
                </div>
              ))}
            </div>
            <p className="mt-3 text-fg-secondary">
              Latest snapshot in each month. Balance changes include transfers, market moves and accrued estimates.
            </p>
          </details>
        )}
        <Link
          className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-primary"
          href="/finance/investments"
        >
          Check investment balances →
        </Link>
      </Card>
      <Card>
        <CardHeader
          title="Mortgage rates in Mexico"
          description={
            (rates.source === 'CF303' ? 'Banxico CF303 · ' : 'Archived Banxico reference · ') +
            formatMonthLong(rates.month)
          }
        />
        <div className="plan-row">
          <span>Average fixed rate</span>
          <strong>{pct(rates.rate)}</strong>
        </div>
        <div className="plan-row">
          <span>Rate on the lowest CAT offer</span>
          <span>{pct(rates.lowCatRate)}</span>
        </div>
        <p className="mt-2 text-sm leading-6 text-fg-secondary">
          {q.entered.rate != null
            ? 'Your entered rate takes priority.'
            : 'We use the average until you enter an offer.'}{' '}
          The lowest CAT in this example was {pct(rates.lowCat)}. The average was {pct(rates.cat)}. Your terms can
          differ.
        </p>
        {q.examples.length > 0 && (
          <>
            <p className="mt-4 text-sm font-semibold">
              {money(q.examples[0].loan)} over {q.examples[0].years} years
            </p>
            {q.examples.map((row) => (
              <div
                className={'plan-row ' + (row.rate === q.values.rate ? 'font-semibold text-primary' : '')}
                key={row.rate}
              >
                <span>
                  {pct(row.rate)} {row.rate === q.values.rate ? '· In use' : '· What if'}
                </span>
                <span>{money(row.payment)} / mo</span>
              </div>
            ))}
          </>
        )}
        <p className="mt-3 text-xs leading-5 text-fg-secondary">
          Rates in{' '}
          <a className="text-primary underline" href={rateSource} target="_blank" rel="noreferrer">
            Banxico’s {formatMonthShort(rates.month, { withYear: true })} comparison
          </a>{' '}
          use a standard 15-year loan. Compare written offers through{' '}
          <a className="text-primary underline" href={mexicoSources.mortgages} target="_blank" rel="noreferrer">
            CONDUSEF
          </a>
          .
        </p>
      </Card>
    </div>
  )
}
