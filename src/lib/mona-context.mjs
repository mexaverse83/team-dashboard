import { payoffId, payoffMarket, westPayoff } from './west-payoff.ts'
import {
  benchmark,
  compareFamily,
  decisionId,
  householdBase,
  mexicoSources,
  stagedFamily,
  validOverrides,
} from './family-decision.ts'

export function familyContext(summary, west, retirement, planner, wealth, rates) {
  const rows = retirement?.records
  const accounts = planner?.entries?.filter((e) => e.kind === 'account')
  const parts = ['MEXICO REFERENCE (dated, never a personal quote): ' + JSON.stringify({ benchmark, mexicoSources })]
  if (rows)
    parts.push(
      'RETIREMENT BY OWNER (AFORE and Infonavit separate): ' +
        JSON.stringify({
          balances: retirement.by_owner,
          updated: rows.map(({ owner, instrument_type, last_updated }) => ({ owner, instrument_type, last_updated })),
        }),
    )
  if (accounts?.length)
    parts.push(
      'CASH SNAPSHOTS (may overlap GBM or the emergency fund, excluded from calculations): ' +
        JSON.stringify(accounts.map(({ date, balance, protected: reserved }) => ({ date, balance, reserved }))),
    )
  else parts.push('No separately confirmed account cash available.')
  const base = summary && west && rows && householdBase(summary, west, retirement)
  const saved = planner?.entries?.find((e) => e.kind === 'family-decision' && e.id === decisionId)
  const record = planner?.entries?.find((e) => e.kind === 'west-payoff' && e.id === payoffId)
  const october = base && planner?.entries && westPayoff(base, saved?.inputs, record, payoffMarket(west, wealth, rates))
  parts.push(
    'WEST OCTOBER PAYOFF (primary decision, amounts in MXN): ' +
      (west && west.target > 0 && west.current_status?.amount_paid >= west.target
        ? 'Recorded purchase price paid. Verify settlement before any further borrowing.'
        : october
          ? JSON.stringify({ ...october, savedDate: record?.date })
          : 'Unavailable. Do not size an October loan from the later delivery projection. Check the planner and payment schedule.'),
  )
  if (base && (!saved || validOverrides(saved.inputs))) {
    const inputs = { ...base.defaults, ...saved?.inputs }
    const result = compareFamily(base, inputs)
    if (result) {
      parts.push(
        'FAMILY DECISION (later delivery comparison, MXN, projections only): ' +
          JSON.stringify({
            base,
            savedDate: saved?.date,
            householdOverrides: saved?.inputs,
            planningData: !planner
              ? 'shared assumptions unavailable, defaults only'
              : saved
                ? 'shared scenario'
                : 'defaults only',
            inputs,
            result,
            deferredFurnitureWithExtraBuffer: stagedFamily(base, inputs),
          }),
      )
      return parts.join('\n')
    }
  }
  parts.push(
    'FAMILY DECISION unavailable. Check WEST, education, AFORE, income history and scenario inputs before sizing a loan.',
  )
  return parts.join('\n')
}

/**
 * @param {{summary?: unknown, widget?: unknown, insights?: unknown, west?: unknown, savings?: unknown, retirement?: unknown, planner?: unknown, wealth?: unknown, rates?: unknown}} data
 */
export function buildMonaFinancialContext(
  { summary, widget, insights, west, savings, retirement, planner, wealth, rates } = {},
  now = new Date(),
) {
  const parts = ['DATA FETCHED AT: ' + now.toISOString()]
  parts.push(familyContext(summary, west, retirement, planner, wealth, rates))
  if (summary)
    parts.push(
      'HOUSEHOLD PLAN: ' +
        JSON.stringify({
          everyday_budget: summary.variable,
          budget_definition:
            'left is for the month, week_left runs through through_date. Negative amounts are overspending. These limits do not establish available cash.',
          income: summary.income,
          cash_flow: summary.cash_flow,
          month_projection: summary.month_projection,
          current_month: summary.current_month,
          spending: summary.spending,
          emergency_fund: summary.emergency_fund,
          goal_funding: summary.goal_funding,
          goals: summary.goals,
          fertility_plan: summary.fertility_plan,
          baby_plan: summary.baby_plan,
          year_end_goal_plan: summary.year_end_goal_plan,
          installments: summary.installments,
          debts: summary.debts,
        }),
    )
  else parts.push('HOUSEHOLD PLAN: unavailable; do not infer current balances from conversation history.')
  if (widget) parts.push('TODAY: ' + JSON.stringify(widget))
  if (west)
    parts.push(
      'WEST APARTMENT: ' +
        JSON.stringify({
          target: west.target,
          delivery: west.delivery_date,
          months_left: west.months_to_delivery,
          current: west.current_status,
          projected: west.projected_at_delivery,
          behavioral: west.behavioral,
          savings_plan: west.savings_plan,
        }),
    )
  parts.push(
    'RECORDED MONTHLY SAVINGS (income minus expenses; not proof of a GBM transfer): ' +
      (savings?.data?.length
        ? JSON.stringify(savings.data)
        : 'unavailable; do not use current projections or scheduled income as historical savings.'),
  )
  if (insights?.insights)
    parts.push(
      'LATEST MONA BRIEF (may be stale; live data takes precedence): ' +
        JSON.stringify({
          generated_at: insights.generated_at,
          insights: insights.insights.map((i) => ({ t: i.title, d: i.detail, cat: i.category })),
        }),
    )
  return parts.join('\n\n')
}
