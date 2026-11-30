import { MarketDataError, parseJsonExact, toDecimal } from './decimal.js'
import { PoliteHttp } from './http.js'
import type { HttpOptions } from './http.js'
import type { InstrumentPriceProvider, InstrumentRequest } from './instruments.js'
import type { PriceQuote } from './types.js'

/**
 * Opt-in price providers for funds and exchange-traded products by ISIN (research/2026-11-30-fund-prices.md).
 * Neither is an official, licensed API: both read what the provider's own web pages load, so they can change or
 * stop without notice. An instance turns them on with `WATCHFLOOR_PRICE_PROVIDERS`; nothing calls them otherwise.
 */

const USER_AGENT = 'watchfloor-price-job (self-hosted; one request per instrument per day)'

/** `YYYY-MM-DD` of an epoch-milliseconds stamp in a timezone (Avanza stamps days at local midnight). */
function dayIn(ms: number, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const positive = (value: string) => !value.startsWith('-') && !/^0(\.0*)?$/u.test(value)

// ─── Fund company NAV: DNB Asset Management ──────────────────────────────────

export const DNB_AM_BASE_URL = 'https://documents.anevis-solutions.com/dnb'

/**
 * Daily NAV of DNB Asset Management funds (also funds it manages for others, sold on their own platforms), from the
 * per-ISIN report file its fund pages load from its data vendor: `<base>/<ISIN>-webreport.json`, price chart
 * `lineChartData[priceLineChart].series[0].data = [["YYYY-MM-DD", nav], …]` in `additionalData.currency`. DNB AM's
 * terms allow storing the information for private use. An ISIN that is not a DNB AM fund gives a 403 or 404: no prices.
 */
export class DnbAmNavClient implements InstrumentPriceProvider {
  readonly id = 'dnb-am'
  readonly http: PoliteHttp
  private readonly baseUrl: string

  constructor(options: HttpOptions & { baseUrl?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? DNB_AM_BASE_URL).replace(/\/$/u, '')
    this.http = new PoliteHttp({ minIntervalMs: 1000, ...options, headers: { 'user-agent': USER_AGENT, ...options.headers } })
  }

  async fetchPrices(request: InstrumentRequest): Promise<PriceQuote[]> {
    // The vendor answers 403 (or 404) for an ISIN it has no report for: not one of DNB AM's funds.
    const response = await this.http.get(`${this.baseUrl}/${encodeURIComponent(request.isin)}-webreport.json`).catch((error: unknown) => {
      if (error instanceof MarketDataError && error.status === 403) return { status: 404, body: '' }
      throw error
    })
    if (response.status === 404 || !response.body) return []
    const json = parseJsonExact(response.body)
    const charts = isRecord(json) && Array.isArray(json.lineChartData) ? json.lineChartData : []
    const chart = charts.find((c): c is Record<string, unknown> => isRecord(c) && c.elementName === 'priceLineChart')
    if (!chart) return []
    const currency = isRecord(chart.additionalData) && typeof chart.additionalData.currency === 'string' ? chart.additionalData.currency : undefined
    const series = Array.isArray(chart.series) && isRecord(chart.series[0]) ? chart.series[0] : undefined
    if (!currency || !series || !Array.isArray(series.data)) throw new MarketDataError('DNB AM report has no price series')
    const quotes: PriceQuote[] = []
    for (const point of series.data) {
      if (!Array.isArray(point) || typeof point[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(point[0])) continue
      const date = point[0]
      if (date < request.from || date > request.to) continue
      const price = toDecimal(point[1] as string)
      if (positive(price)) quotes.push({ date, base: request.isin, quote: currency, price, provider: this.id, source: 'nav' })
    }
    return quotes.sort((a, b) => a.date.localeCompare(b.date))
  }
}

// ─── Avanza (unofficial) ─────────────────────────────────────────────────────

export const AVANZA_BASE_URL = 'https://www.avanza.se/_api'

interface AvanzaHit { type: string; orderBookId: string; title: string; currency?: string }

/**
 * Prices from the JSON Avanza's own pages load, without an account. No published API and no terms for it: it can
 * change without notice, and the instance owner decides whether to use it. ISIN → order book by the site search;
 * funds give their daily NAV (`fund-guide/chart`), everything else the daily close on its market (`price-chart`).
 * Requests are a year at a time, so long ranges stay daily. A listing in another currency than the instrument's is
 * not used. Days are Stockholm days.
 */
export class AvanzaClient implements InstrumentPriceProvider {
  readonly id = 'avanza'
  readonly http: PoliteHttp
  private readonly baseUrl: string

  constructor(options: HttpOptions & { baseUrl?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? AVANZA_BASE_URL).replace(/\/$/u, '')
    this.http = new PoliteHttp({ minIntervalMs: 1000, ...options, headers: { 'user-agent': USER_AGENT, ...options.headers } })
  }

  /** Order books whose search hit is this ISIN, funds first. */
  async search(isin: string): Promise<AvanzaHit[]> {
    const response = await this.http.postJson(`${this.baseUrl}/search/filtered-search`, {
      query: isin, searchFilter: { types: [] }, pagination: { from: 0, size: 10 },
    })
    if (response.status === 404 || !response.body) return []
    const json = JSON.parse(response.body) as unknown
    const hits = isRecord(json) && Array.isArray(json.hits) ? json.hits : []
    return hits.filter(isRecord).flatMap((h) => typeof h.orderBookId === 'string' && typeof h.type === 'string'
      ? [{ type: h.type, orderBookId: h.orderBookId, title: typeof h.title === 'string' ? h.title : '',
          ...(isRecord(h.price) && typeof h.price.currency === 'string' ? { currency: h.price.currency } : {}) }]
      : []).sort((a, b) => Number(b.type === 'FUND') - Number(a.type === 'FUND'))
  }

  async fetchPrices(request: InstrumentRequest): Promise<PriceQuote[]> {
    const hit = (await this.search(request.isin)).find((h) => h.type === 'FUND' || h.currency === request.currency)
    if (!hit) return []
    const fund = hit.type === 'FUND'
    if (fund) {
      // The search does not give a fund's currency; its guide does.
      const guide = await this.http.get(`${this.baseUrl}/fund-guide/guide/${hit.orderBookId}`)
      const info = guide.body ? JSON.parse(guide.body) as unknown : undefined
      if (!isRecord(info) || info.isin !== request.isin || info.currency !== request.currency) return []
    }
    const quotes = new Map<string, PriceQuote>()
    for (const [from, to] of yearChunks(request.from, request.to)) {
      const response = await this.http.get(fund
        ? `${this.baseUrl}/fund-guide/chart/${hit.orderBookId}/${from}/${to}?raw=true`
        : `${this.baseUrl}/price-chart/stock/${hit.orderBookId}?from=${from}&to=${to}&resolution=day`)
      if (response.status === 404 || !response.body) continue
      const json = parseJsonExact(response.body)
      const points = !isRecord(json) ? [] : fund
        ? (Array.isArray(json.dataSerie) ? json.dataSerie : []).filter(isRecord).map((p) => [p.x, p.y] as const)
        : (Array.isArray(json.ohlc) ? json.ohlc : []).filter(isRecord).map((p) => [p.timestamp, p.close] as const)
      for (const [stamp, value] of points) {
        if (stamp === undefined || value === undefined || value === null) continue
        const date = dayIn(Number(stamp), 'Europe/Stockholm')
        const price = toDecimal(value as string)
        if (date < request.from || date > request.to || !positive(price)) continue
        quotes.set(date, { date, base: request.isin, quote: request.currency, price, provider: this.id, source: fund ? 'nav' : 'close' })
      }
    }
    return [...quotes.values()].sort((a, b) => a.date.localeCompare(b.date))
  }
}

/** `[from, to]` split at year ends. */
export function yearChunks(from: string, to: string): [string, string][] {
  const out: [string, string][] = []
  for (let start = from; start <= to;) {
    const end = `${start.slice(0, 4)}-12-31`
    out.push([start, end < to ? end : to])
    start = `${Number(start.slice(0, 4)) + 1}-01-01`
  }
  return out
}

// ─── Configuration ───────────────────────────────────────────────────────────

export type InstrumentProviderId = 'dnb-am' | 'avanza'
export const INSTRUMENT_PROVIDER_IDS: readonly InstrumentProviderId[] = ['dnb-am', 'avanza']

/** The providers named, in that order (unknown names are ignored), sharing one injected fetch and sleep. */
export function createInstrumentPriceProviders(ids: readonly string[], options: HttpOptions = {}): InstrumentPriceProvider[] {
  return ids.flatMap((id): InstrumentPriceProvider[] => {
    switch (id) {
      case 'dnb-am': return [new DnbAmNavClient(options)]
      case 'avanza': return [new AvanzaClient(options)]
      default: return []
    }
  })
}
