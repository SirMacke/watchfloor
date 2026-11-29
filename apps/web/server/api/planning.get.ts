import { getPlanning } from '../services'

export default defineEventHandler(async () => {
  const planning = await getPlanning()
  if (!planning) throw createError({ statusCode: 404, statusMessage: 'No accounts yet' })
  return planning
})
