import { getAssetClass } from '../../services'

export default defineEventHandler(async (event) => {
  const detail = await getAssetClass(getRouterParam(event, 'class') ?? '')
  if (!detail) throw createError({ statusCode: 404, statusMessage: 'Asset class not found' })
  return detail
})
