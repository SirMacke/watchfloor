export type FxProviderId = 'riksbank' | 'ecb' | 'frankfurter'

/**
 * One daily fix. Same direction convention as the domain `FxRate`: `rate` is the amount of `toCurrency`
 * per one unit of `fromCurrency`. `direction` records how it was obtained from the provider's series.
 */
export interface FxQuote {
  /** Fixing date, `YYYY-MM-DD`. */
  date: string
  fromCurrency: string
  toCurrency: string
  /** Decimal string. */
  rate: string
  provider: FxProviderId
  /** `direct`: as published; `inverted`: 1 / published; `cross`: two published rates via `via`. */
  direction: 'direct' | 'inverted' | 'cross'
  seriesId?: string
  via?: string
}

export interface PriceQuote {
  date: string
  /** Asset priced, e.g. `BTC`. */
  base: string
  /** Quote currency, e.g. `EUR`. */
  quote: string
  /** Close price as a decimal string. */
  price: string
  provider: string
  source: string
}

export interface FxRequest {
  /** Currencies to convert to (or from) `target`. */
  currencies: readonly string[]
  /** Usually the instance base currency. */
  target: string
  from: string
  to: string
}

/** Anything that can return daily fixes `currency → target` for a date range. */
export interface FxProvider {
  readonly id: FxProviderId
  /** Set when the provider has rates into this currency only; it is then not asked for another target. */
  readonly onlyTarget?: string
  /** Quotes with `fromCurrency` = each requested currency and `toCurrency` = target. */
  fetchRates(request: FxRequest): Promise<FxQuote[]>
}

export type FetchLike = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  status: number
  ok: boolean
  headers: { get(name: string): string | null }
  text(): Promise<string>
}>
