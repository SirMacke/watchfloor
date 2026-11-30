import { describe, expect, it } from 'vitest'
import {
  AvanzaClient, DnbAmNavClient, createInstrumentPriceProviders, isIsin, monthEndAndLatest, yearChunks,
} from '../src/index.js'
import type { FetchLike, PriceQuote } from '../src/index.js'

// Invented instruments and prices; the response shapes follow the providers' own JSON (research/2026-11-30-fund-prices.md).
const FUND = 'SE00000000F0'
const ETP = 'XS00000000E3'

function replay(routes: Record<string, unknown>) {
  const calls: { url: string; method?: string; body?: string }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, ...(init?.method ? { method: init.method } : {}), ...(init?.body ? { body: init.body } : {}) })
    const key = Object.keys(routes).find((k) => url.includes(k))
    const body = key === undefined ? undefined : routes[key]
    const status = body === undefined ? 404 : 200
    return { status, ok: status === 200, headers: { get: () => null }, text: async () => (body === undefined ? '' : JSON.stringify(body)) }
  }
  return { fetch, calls }
}
const fast = { sleep: async () => {} }
/** Stockholm midnight of a day, as Avanza stamps its points. */
const stamp = (date: string) => Date.parse(`${date}T00:00:00+01:00`)

describe('instrument prices', () => {
  it('checks ISINs', () => {
    expect(isIsin(FUND)).toBe(true)
    expect(isIsin('US0378331005')).toBe(true)
    expect(isIsin('US0378331006')).toBe(false)
    expect(isIsin('BTC')).toBe(false)
  })

  it('keeps the last quote of each month', () => {
    const q = (date: string, price: string): PriceQuote => ({ date, base: FUND, quote: 'SEK', price, provider: 'x', source: 'nav' })
    expect(monthEndAndLatest([q('2026-02-02', '3'), q('2026-01-30', '2'), q('2026-01-02', '1')]).map((p) => [p.date, p.price]))
      .toEqual([['2026-01-30', '2'], ['2026-02-02', '3']])
    expect(yearChunks('2024-11-01', '2026-02-10')).toEqual([['2024-11-01', '2024-12-31'], ['2025-01-01', '2025-12-31'], ['2026-01-01', '2026-02-10']])
  })

  it('reads a fund company NAV report by ISIN, in its own currency', async () => {
    const { fetch, calls } = replay({
      [`${FUND}-webreport.json`]: { lineChartData: [
        { elementName: 'performanceLineChart', series: [{ data: [['2026-01-30', 1.5]] }] },
        { elementName: 'priceLineChart', additionalData: { currency: 'SEK' }, series: [{ name: 'Exempelfond', data: [
          ['2025-12-30', 99.5], ['2026-01-29', 101.25], ['2026-01-30', 102.125], ['2026-02-02', 0],
        ] }] },
      ] },
    })
    const client = new DnbAmNavClient({ fetch, ...fast })
    const quotes = await client.fetchPrices({ isin: FUND, currency: 'SEK', from: '2026-01-01', to: '2026-02-28' })
    expect(quotes).toEqual([
      { date: '2026-01-29', base: FUND, quote: 'SEK', price: '101.25', provider: 'dnb-am', source: 'nav' },
      { date: '2026-01-30', base: FUND, quote: 'SEK', price: '102.125', provider: 'dnb-am', source: 'nav' },
    ])
    expect(calls[0]!.url).toBe(`https://documents.anevis-solutions.com/dnb/${FUND}-webreport.json`)
    // Not one of its funds: a 404 (or the vendor's 403), no prices.
    expect(await client.fetchPrices({ isin: ETP, currency: 'SEK', from: '2026-01-01', to: '2026-02-28' })).toEqual([])
    const forbidden: FetchLike = async () => ({ status: 403, ok: false, headers: { get: () => null }, text: async () => 'Forbidden' })
    expect(await new DnbAmNavClient({ fetch: forbidden, ...fast }).fetchPrices({ isin: ETP, currency: 'SEK', from: '2026-01-01', to: '2026-02-28' })).toEqual([])
  })

  it('finds an Avanza fund by ISIN and reads its NAV a year at a time', async () => {
    const { fetch, calls } = replay({
      'search/filtered-search': { hits: [{ type: 'FUND', orderBookId: '111', title: 'Exempelfond', price: { currency: null } }] },
      'fund-guide/guide/111': { isin: FUND, currency: 'SEK', name: 'Exempelfond' },
      'fund-guide/chart/111/2025-12-01/2025-12-31': { dataSerie: [{ x: stamp('2025-12-30'), y: 98.5 }] },
      'fund-guide/chart/111/2026-01-01/2026-01-31': { dataSerie: [{ x: stamp('2026-01-29'), y: 100 }, { x: stamp('2026-01-30'), y: 101.5 }] },
    })
    const quotes = await new AvanzaClient({ fetch, ...fast }).fetchPrices({ isin: FUND, currency: 'SEK', from: '2025-12-01', to: '2026-01-31' })
    expect(quotes.map((q) => [q.date, q.price, q.quote, q.source])).toEqual([
      ['2025-12-30', '98.5', 'SEK', 'nav'], ['2026-01-29', '100', 'SEK', 'nav'], ['2026-01-30', '101.5', 'SEK', 'nav'],
    ])
    expect(calls[0]).toMatchObject({ method: 'POST', body: JSON.stringify({ query: FUND, searchFilter: { types: [] }, pagination: { from: 0, size: 10 } }) })
    // A fund in another currency than the instrument's is not used.
    expect(await new AvanzaClient({ fetch, ...fast }).fetchPrices({ isin: FUND, currency: 'EUR', from: '2026-01-01', to: '2026-01-31' })).toEqual([])
  })

  it('reads the daily close of a listed product in the listing currency only', async () => {
    const { fetch } = replay({
      'search/filtered-search': { hits: [
        { type: 'CERTIFICATE', orderBookId: '222', title: 'Exempel ETP (EUR)', price: { currency: 'EUR' } },
        { type: 'CERTIFICATE', orderBookId: '333', title: 'Exempel ETP', price: { currency: 'SEK' } },
      ] },
      'price-chart/stock/333?from=2026-01-01&to=2026-01-31&resolution=day': { ohlc: [
        { timestamp: stamp('2026-01-29'), close: 75.5 }, { timestamp: stamp('2026-01-30'), close: 74.25 },
      ] },
    })
    const quotes = await new AvanzaClient({ fetch, ...fast }).fetchPrices({ isin: ETP, currency: 'SEK', from: '2026-01-01', to: '2026-01-31' })
    expect(quotes.map((q) => [q.date, q.price, q.source])).toEqual([['2026-01-29', '75.5', 'close'], ['2026-01-30', '74.25', 'close']])
  })

  it('creates only the providers named', () => {
    expect(createInstrumentPriceProviders(['avanza', 'unknown', 'dnb-am']).map((p) => p.id)).toEqual(['avanza', 'dnb-am'])
    expect(createInstrumentPriceProviders([])).toEqual([])
  })
})
