import { getAssetClassHistory } from '../../../services'

/** A class's month-ends split by account, for the Overview's drill-down (`ClassHistory`). */
export default defineEventHandler(async (event) => {
  const history = await getAssetClassHistory(getRouterParam(event, 'class') ?? '')
  if (!history) throw createError({ statusCode: 404, statusMessage: 'Asset class not found' })
  return history
})
