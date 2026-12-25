import { closePolicy } from '../write/context'

/**
 * Puts the instance's base currency and timezone on every request, for the page renderer (app/plugins/instance.ts).
 * They are read from the environment, as the engine reads them (`closePolicy`): a page never depends on the
 * database or on a second request to know which currency its labels are in.
 */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('request', (event) => {
    const { baseCurrency, timezone } = closePolicy()
    event.context.instance = { currency: baseCurrency, timezone }
  })
})
