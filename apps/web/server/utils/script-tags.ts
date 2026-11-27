/**
 * Attributes every `<script>` tag the server renders must carry.
 *
 * - `data-cfasync="false"`: Cloudflare Rocket Loader skips such scripts. When Rocket Loader is on for the
 *   hostname it rewrites every other script's `type` and replays it later, so the inline `window.__NUXT__`
 *   config runs after the entry module (or never) and the app does not hydrate. The attribute is placed first,
 *   before `src`, as Cloudflare documents it. Rocket Loader should still be off for the hostname (deploy/README.md).
 * - `nonce`: the per-request CSP nonce (production only; see plugins/00-security.ts).
 */
export const CFASYNC = 'data-cfasync="false"'

export function stampScriptTags(chunk: string, nonce?: string): string {
  return chunk.replace(/<script(?=[\s>])([^>]*)>/giu, (tag, attrs: string) => {
    let out = attrs
    if (nonce && !/\snonce=/iu.test(out)) out = ` nonce="${nonce}"${out}`
    if (!/\sdata-cfasync=/iu.test(out)) out = ` ${CFASYNC}${out}`
    return out === attrs ? tag : `<script${out}>`
  })
}
