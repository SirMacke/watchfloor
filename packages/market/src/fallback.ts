import type { FxProvider, FxProviderId, FxQuote, FxRequest } from './types.js'

export interface FallbackResult {
  quotes: FxQuote[]
  /** Provider used per currency, or the errors that left it without data. */
  coverage: Record<string, { provider?: FxProviderId; errors: { provider: FxProviderId; message: string }[] }>
}

/**
 * Asks providers in order (e.g. Riksbank, then Frankfurter) currency by currency and keeps the first
 * that returns any rows. The provider used is recorded on every quote and in `coverage` (plan §5.2).
 */
export async function fetchFxWithFallback(providers: readonly FxProvider[], request: FxRequest): Promise<FallbackResult> {
  const quotes: FxQuote[] = []
  const coverage: FallbackResult['coverage'] = {}
  for (const currency of request.currencies) {
    if (currency === request.target) continue
    const entry: FallbackResult['coverage'][string] = { errors: [] }
    coverage[currency] = entry
    for (const provider of providers) {
      if (provider.onlyTarget && provider.onlyTarget !== request.target) continue
      try {
        const rows = (await provider.fetchRates({ ...request, currencies: [currency] }))
          .filter((q) => q.fromCurrency === currency && q.toCurrency === request.target)
        if (rows.length > 0) {
          quotes.push(...rows)
          entry.provider = provider.id
          break
        }
        entry.errors.push({ provider: provider.id, message: 'no rows' })
      } catch (error) {
        entry.errors.push({ provider: provider.id, message: (error as Error).message })
      }
    }
  }
  return { quotes, coverage }
}
