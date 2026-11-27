import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // PGlite boots a WASM Postgres per client; the demo seed writes ~10k rows.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
})
