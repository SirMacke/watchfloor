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
    '~/assets/flow-plan-data.css',
  ],
  nitro: { preset: 'node-server' },
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'color-scheme', content: 'dark' },
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'referrer', content: 'no-referrer' },
      ],
    },
  },
  router: { options: { scrollBehaviorType: 'auto' } },
  typescript: { strict: true },
})
