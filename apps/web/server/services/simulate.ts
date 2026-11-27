import type { AssetClass, PlanningInputs, PlanningResponse } from '../../shared/types/dashboard'

/**
 * Deterministic projection behind the Planning page (display only: nothing here is stored).
 *
 * It runs on the server for `GET /api/planning/projection`, and the Planning page imports the same
 * pure function through `app/utils/projection.ts` so edited inputs respond without a round trip.
 * It has no imports beyond the shared contract types, so it is safe in both bundles. The overview
 * forecast runs on the domain engine instead (`forecast.ts`); these rules move there with
 * versioned assumptions (M5).
 */
export type ProjectionCase = 'base' | 'part' | 'low' | 'high'
export interface ProjectionPoint {
  /** Months after the opening close. */
  step: number
  year: number
  month: number
  net: number
  /** Price level relative to the opening close. */
  deflator: number
  balances: Record<AssetClass, number>
  debt: number
}
export interface ProjectionPath {
  /** The opening close, then each December up to the horizon. */
  rows: ProjectionPoint[]
  /** First month where net worth reaches the inflation-adjusted target. */
  independence: ProjectionPoint | null
}

const HORIZON_MONTHS = 360

export function simulate(plan: PlanningResponse, inputs: PlanningInputs, kind: ProjectionCase): ProjectionPath {
  const start = plan.opening
  const classes = plan.classes.map(({ key }) => key)
  const balances = Object.fromEntries(classes.map(key => [key, Number(start.assets[key])])) as Record<AssetClass, number>
  const annual: Record<string, number> = { ...inputs }
  if (kind === 'low' || kind === 'high') {
    // Scenarios shift the edited returns by the same margin they shift the defaults.
    for (const [key, value] of Object.entries(plan.scenarioReturns[kind])) {
      annual[key] = (annual[key] ?? 0) + value - (plan.baseReturns[key as AssetClass] ?? 0)
    }
  }
  const monthly = Object.fromEntries(classes.map(key => [key, Math.pow(1 + (annual[key] ?? 0), 1 / 12)]))
  const target = Number(plan.target), retained = Number(plan.retained), dividendCap = Number(plan.dividend)
  const amortization = Number(plan.amortization)
  const spendUp = kind === 'low' ? plan.downsideSpending : 0
  let debt = Number(start.debt)
  let independence: ProjectionPoint | null = null

  function point(step: number, year: number, month: number): ProjectionPoint {
    const deflator = Math.pow(1 + inputs.inflation, step / 12)
    const net = Object.values(balances).reduce((sum, value) => sum + value, -debt)
    const snapshot = { step, year, month, net, deflator, balances: { ...balances }, debt }
    if (!independence && net >= target * deflator) independence = snapshot
    return snapshot
  }

  const startMonth = start.month - 1
  const rows = [point(0, start.year, start.month)]
  for (let step = 1; step <= HORIZON_MONTHS; step++) {
    const index = start.index + step
    const year = start.year + Math.floor((startMonth + step) / 12), month = (startMonth + step) % 12
    for (const key of classes) balances[key] *= monthly[key]!
    balances.company += retained
    if (month === 3) {
      // April dividend: at most half of company equity; 80% reaches the owner after tax.
      const dividend = Math.min(dividendCap, Math.max(0, balances.company) * .5)
      balances.company -= dividend
      balances.cash += dividend * .8
    }
    const wind = Math.min(balances.p2p, 1500)
    balances.p2p -= wind
    balances.cash += wind
    const pay = kind === 'part' && index >= plan.partTime.index ? plan.partTime.factor : 1
    // Only the salary part of income changes with working hours.
    const income = inputs.income * (1 - plan.salaryShare + plan.salaryShare * pay * (1 + inputs.salary) ** (step / 12))
    const spend = inputs.spending * (1 + inputs.inflation) ** (step / 12) * (1 + spendUp)
    const principal = Math.min(amortization, debt)
    debt -= principal
    for (const [key, share] of Object.entries(plan.allocation)) {
      balances[key as AssetClass] += (income - spend - principal) * share
    }
    for (const event of plan.events) {
      if (event.index === index) {
        balances.cash += Number(event.cash)
        balances.physical += Number(event.physical)
      }
    }
    const snapshot = point(step, year, month + 1)
    if (month === 11 && year <= plan.horizonYear && year > start.year) rows.push(snapshot)
  }
  return { rows, independence }
}
