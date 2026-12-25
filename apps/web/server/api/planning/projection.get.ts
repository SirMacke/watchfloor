import type { PlanningInputs } from '../../../shared/types/dashboard'
import { getProjection } from '../../services'

const KEYS: (keyof PlanningInputs)[] = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto', 'income', 'spending', 'inflation', 'salary']

/**
 * GET /api/planning/projection?income=52000&broker=0.07 … → the Planning projection for those
 * inputs, one path per case (`base`, `part`, `low`, `high`). Omitted inputs use the plan defaults.
 * Rates are annual fractions; income and spending are in the base currency per month.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const inputs: Partial<PlanningInputs> = {}
  for (const key of KEYS) {
    const raw = query[key]
    if (raw === undefined || raw === '') continue
    const value = Number(raw)
    const rate = key !== 'income' && key !== 'spending'
    if (!Number.isFinite(value) || (rate ? value <= -1 || value > 10 : Math.abs(value) > 1e9)) {
      throw createError({ statusCode: 400, statusMessage: `Invalid ${key}` })
    }
    inputs[key] = value
  }
  const paths = await getProjection(inputs)
  if (!paths) throw createError({ statusCode: 404, statusMessage: 'No accounts yet' })
  return paths
})
