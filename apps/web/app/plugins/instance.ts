import type { MetaResponse } from '#shared/types/dashboard'

/**
 * The instance's base currency and timezone (WATCHFLOOR_BASE_CURRENCY, WATCHFLOOR_TIMEZONE), read once from
 * `/api/meta` on the server and carried to the browser in the page payload. Every label and time is printed with
 * them from the first render on both sides, so nothing flashes in another currency and hydration agrees.
 */
export default defineNuxtPlugin(async () => {
  const meta = useState<MetaResponse | null>('instance', () => null)
  // The browser only asks when the server could not, e.g. after an error page.
  if (!meta.value) meta.value = await useRequestFetch()<MetaResponse>('/api/meta').catch(() => null)
  if (meta.value) setInstance(meta.value)
})
