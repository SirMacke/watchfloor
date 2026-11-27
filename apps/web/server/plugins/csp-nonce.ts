// Stamp the per-request CSP nonce on the inline scripts Nuxt renders (runtime config, import map).
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('render:html', (html, { event }) => {
    const nonce = event.context.cspNonce
    if (!nonce) return
    const stamp = (chunk: string) => chunk.replace(/<script(?![^>]*\snonce=)/g, `<script nonce="${nonce}"`)
    html.head = html.head.map(stamp)
    html.bodyPrepend = html.bodyPrepend.map(stamp)
    html.bodyAppend = html.bodyAppend.map(stamp)
  })
})
