import { MarketDataError, divide, parseJsonExact } from './decimal.js'
import { PoliteHttp } from './http.js'
import type { HttpOptions } from './http.js'
import type { FxProvider, FxQuote, FxRequest } from './types.js'

export const RIKSBANK_BASE_URL = 'https://api.riksbank.se/swea/v1'

export interface RiksbankSeries {
  seriesId: string
  source: string
  shortDescription: string
  midDescription: string
  longDescription: string
  groupId: number
  observationMinDate: string
  observationMaxDate: string
  seriesClosed: boolean
}

export interface RiksbankObservation {
  date: string
  /** Decimal string, exactly as published. */
  value: string
}

export interface RiksbankOptions extends HttpOptions {
  /** Optional subscription key (header `Ocp-Apim-Subscription-Key`); raises the limit to 200 calls per minute. */
  apiKey?: string
  baseUrl?: string
}

/** Riksbank currency group in SWEA; its series `SEK<CUR>PMI` give SEK per one unit of `<CUR>`. */
export const RIKSBANK_FX_GROUP = 130
const ANONYMOUS_INTERVAL_MS = 12_500
const KEYED_INTERVAL_MS = 350

export function riksbankSeriesId(currency: string): string {
  if (!/^[A-Z]{3}$/u.test(currency)) throw new MarketDataError(`Invalid currency: ${currency}`)
  return `SEK${currency}PMI`
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(value)
}

/**
 * Client for the Riksbank SWEA API (interest and exchange rates). Anonymous use is limited to a few
 * calls per minute, so requests are spaced 12.5 s apart unless a key is supplied, and 429 responses wait
 * for `Retry-After`. Inject `fetch`, `sleep` and `now` for tests.
 */
export class RiksbankClient implements FxProvider {
  readonly id = 'riksbank' as const
  readonly onlyTarget = 'SEK'
  readonly http: PoliteHttp
  private readonly baseUrl: string
  private seriesCache?: Promise<RiksbankSeries[]>

  constructor(options: RiksbankOptions = {}) {
    this.baseUrl = (options.baseUrl ?? RIKSBANK_BASE_URL).replace(/\/$/u, '')
    this.http = new PoliteHttp({
      ...options,
      minIntervalMs: options.minIntervalMs ?? (options.apiKey ? KEYED_INTERVAL_MS : ANONYMOUS_INTERVAL_MS),
      headers: { ...options.headers, ...(options.apiKey ? { 'Ocp-Apim-Subscription-Key': options.apiKey } : {}) },
    })
  }

  private async getJson(path: string): Promise<unknown> {
    const { status, body } = await this.http.get(`${this.baseUrl}${path}`)
    if (status === 204 || status === 404 || !body.trim()) return []
    try {
      return parseJsonExact(body)
    } catch {
      throw new MarketDataError('Riksbank returned invalid JSON')
    }
  }

  /** All SWEA series (cached per client). */
  listSeries(): Promise<RiksbankSeries[]> {
    this.seriesCache ??= this.getJson('/Series').then((data) => {
      if (!Array.isArray(data)) throw new MarketDataError('Unexpected series response')
      return data.map((s) => ({ ...s, groupId: Number(s.groupId) }) as RiksbankSeries)
    })
    return this.seriesCache
  }

  /** Daily SEK exchange-rate series (`SEK<CUR>PMI`), open and closed. */
  async listFxSeries(): Promise<(RiksbankSeries & { currency: string })[]> {
    return (await this.listSeries())
      .filter((s) => s.groupId === RIKSBANK_FX_GROUP && /^SEK[A-Z]{3}PMI$/u.test(s.seriesId))
      .map((s) => ({ ...s, currency: s.seriesId.slice(3, 6) }))
  }

  async observations(seriesId: string, from: string, to: string): Promise<RiksbankObservation[]> {
    if (!/^[A-Z0-9_]+$/u.test(seriesId)) throw new MarketDataError(`Invalid series id: ${seriesId}`)
    if (!isDate(from) || !isDate(to) || from > to) throw new MarketDataError('Invalid date range')
    const data = await this.getJson(`/Observations/${seriesId}/${from}/${to}`)
    if (!Array.isArray(data)) throw new MarketDataError('Unexpected observations response')
    return data
      .filter((o): o is { date: string; value: string } => typeof o?.date === 'string' && typeof o?.value === 'string')
      .map((o) => ({ date: o.date.slice(0, 10), value: o.value }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  }

  /**
   * Daily fixes for one currency against SEK. `toSek` (default) gives `<CUR> → SEK` as published;
   * `fromSek` gives `SEK → <CUR>` as the inverse, rounded to 10 decimals.
   */
  async fxRates(currency: string, from: string, to: string, direction: 'toSek' | 'fromSek' = 'toSek'): Promise<FxQuote[]> {
    if (currency === 'SEK') return []
    const seriesId = riksbankSeriesId(currency)
    const rows = await this.observations(seriesId, from, to)
    return rows.map((o) => direction === 'toSek'
      ? { date: o.date, fromCurrency: currency, toCurrency: 'SEK', rate: o.value, provider: 'riksbank', direction: 'direct', seriesId }
      : { date: o.date, fromCurrency: 'SEK', toCurrency: currency, rate: divide('1', o.value), provider: 'riksbank', direction: 'inverted', seriesId })
  }

  /** FxProvider: `<CUR> → target`. Riksbank publishes SEK crosses only, so the target must be SEK. */
  async fetchRates(request: FxRequest): Promise<FxQuote[]> {
    if (request.target !== 'SEK') throw new MarketDataError('Riksbank publishes SEK rates only')
    const result: FxQuote[] = []
    for (const currency of request.currencies) result.push(...await this.fxRates(currency, request.from, request.to))
    return result
  }
}
