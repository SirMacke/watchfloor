import { describe, expect, it } from 'vitest'
import { stampScriptTags } from '../server/utils/script-tags'

describe('script tag stamping', () => {
  it('adds data-cfasync first and the nonce to every script', () => {
    const html = '<script type="module" src="/_nuxt/entry.js" crossorigin></script><script>window.__NUXT__={}</script>'
      + '<script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">[]</script>'
    expect(stampScriptTags(html, 'n0')).toBe(
      '<script data-cfasync="false" nonce="n0" type="module" src="/_nuxt/entry.js" crossorigin></script>'
      + '<script data-cfasync="false" nonce="n0">window.__NUXT__={}</script>'
      + '<script data-cfasync="false" nonce="n0" type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">[]</script>')
  })

  it('works without a nonce, keeps existing attributes and leaves other tags alone', () => {
    expect(stampScriptTags('<script>a</script>')).toBe('<script data-cfasync="false">a</script>')
    expect(stampScriptTags('<script data-cfasync="false" nonce="x">a</script>', 'y')).toBe('<script data-cfasync="false" nonce="x">a</script>')
    expect(stampScriptTags('<link rel="modulepreload" href="/a.js"><noscript>x</noscript><scripts>')).toBe('<link rel="modulepreload" href="/a.js"><noscript>x</noscript><scripts>')
  })
})
