import { getAccountDetail } from '../../services'

export default defineEventHandler(async (event) => {
  const detail = await getAccountDetail(getRouterParam(event, 'id') ?? '')
  if (!detail) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  return detail
})
