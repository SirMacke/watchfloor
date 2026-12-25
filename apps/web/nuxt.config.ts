import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  compatibilityDate: '2026-11-27',
  devtools: { enabled: false },
  telemetry: false,
  // Dev mode is only served to loopback clients (server/utils/access.ts).
  devServer: { host: '127.0.0.1' },
  components: [{ path: '~/components', pathPrefix: false }],
  css: [
    '~/assets/floor.css',
    '~/assets/accounts.css',
    '~/assets/crypto-p2p.css',
    '~/assets/account-physical-bank.css',
    '~/assets/account-class.css',
    '~/assets/flow-plan-data.css',
  ],
  // The built files are stored gzip- and brotli-compressed next to the originals and served that way; pages and
  // API JSON are compressed per response (server/utils/compress.ts).
  nitro: {
    preset: 'node-server',
    compressPublicAssets: { gzip: true, brotli: true },
    // The workspace packages are part of the bundle. The dev server would leave a plain .mjs file in them out.
    externals: { inline: [fileURLToPath(new URL('../../packages/', import.meta.url))] },
  },
  // Asset classes have pages (/assets/brokerage); the list of them is the Accounts page.
  routeRules: { '/assets': { redirect: { to: '/accounts', statusCode: 301 } } },
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'color-scheme', content: 'dark' },
        { name: 'theme-color', content: '#080808' },
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'referrer', content: 'no-referrer' },
      ],
      // Sources and the other options: design/logo (node design/logo/build.mjs --wire N).
      link: [
        { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
        { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        // The manifest sits behind the access gate like everything else; without credentials the fetch is denied.
        { rel: 'manifest', href: '/site.webmanifest', crossorigin: 'use-credentials' },
      ],
    },
  },
  router: { options: { scrollBehaviorType: 'auto' } },
  typescript: { strict: true },
})
