import { stampScriptTags } from '../utils/script-tags'

// Stamp every script Nuxt renders (entry module, runtime config, payload, import map) with the per-request
// CSP nonce and `data-cfasync="false"`, so Cloudflare Rocket Loader cannot defer or reorder them.
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('render:html', (html, { event }) => {
    const nonce: string | undefined = event.context.cspNonce
    const stamp = (chunk: string) => stampScriptTags(chunk, nonce)
    html.head = html.head.map(stamp)
    html.bodyPrepend = html.bodyPrepend.map(stamp)
    html.body = html.body.map(stamp)
    html.bodyAppend = html.bodyAppend.map(stamp)
  })
})
