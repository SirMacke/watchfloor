import type { MetaResponse } from '#shared/types/dashboard'
import type { InstanceSettings } from '#shared/utils/format'

/**
 * The instance's base currency and timezone (WATCHFLOOR_BASE_CURRENCY, WATCHFLOOR_TIMEZONE). The server knows its
 * own settings without asking anyone (server/plugins/instance.ts) and carries them to the browser in the page
 * payload. Every label and time is printed with them from the first render on both sides, so nothing flashes in
 * another currency and hydration agrees.
 *
 * `/api/meta` is still read once per page load for the top bar (the demo mark). It can fail, e.g. while the
 * database is away; the settings do not depend on it.
 */
export default defineNuxtPlugin(async () => {
  const settings = useState<InstanceSettings | null>('settings', () => useRequestEvent()?.context.instance ?? null)
  const meta = useState<MetaResponse | null>('instance', () => null)
  if (!meta.value) meta.value = await useRequestFetch()<MetaResponse>('/api/meta').catch(() => null)
  // A page that got no settings from its server asks for them; without an answer nothing is printed in a guessed currency.
  const known = settings.value ?? meta.value
  if (!known) throw createError({ statusCode: 503, statusMessage: 'The instance settings are unavailable', fatal: true })
  setInstance(known)
})
