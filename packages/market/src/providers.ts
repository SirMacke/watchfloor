import { EcbClient, FrankfurterClient } from './ecb.js'
import { RiksbankClient } from './riksbank.js'
import type { FetchLike, FxProvider, FxProviderId } from './types.js'

export interface FxProviderOptions {
  fetch?: FetchLike
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  /** Riksbank subscription key; without it requests are spaced 12.5 s apart. */
  riksbankApiKey?: string
  /** Provider order; default Riksbank, then Frankfurter, then the ECB Data Portal (plan §5.2). */
  order?: readonly FxProviderId[]
}

export const DEFAULT_FX_ORDER: readonly FxProviderId[] = ['riksbank', 'frankfurter', 'ecb']

/** The FX providers in fallback order, sharing one injected fetch, sleep and clock. */
export function createFxProviders(options: FxProviderOptions = {}): FxProvider[] {
  const http = { ...(options.fetch ? { fetch: options.fetch } : {}), ...(options.sleep ? { sleep: options.sleep } : {}), ...(options.now ? { now: options.now } : {}) }
  return (options.order ?? DEFAULT_FX_ORDER).map((id) => {
    switch (id) {
      case 'riksbank': return new RiksbankClient({ ...http, ...(options.riksbankApiKey ? { apiKey: options.riksbankApiKey } : {}) })
      case 'frankfurter': return new FrankfurterClient(http)
      case 'ecb': return new EcbClient(http)
    }
  })
}

let fiat: Set<string> | undefined
/** ISO 4217 currency codes known to the runtime; excludes crypto tickers and instrument symbols. */
export function isFiatCurrency(code: string): boolean {
  fiat ??= new Set(Intl.supportedValuesOf('currency'))
  return fiat.has(code)
}
