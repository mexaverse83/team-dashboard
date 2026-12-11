import { PlanClient } from '@/components/finance/planner/plan-client'

export default async function Plan({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams
  return <PlanClient view={view} />
}
