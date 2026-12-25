import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EcbClient, FrankfurterClient, MarketDataError, PoliteHttp, RiksbankClient, divide, fetchFxWithFallback, groupByPair,
  latestOnOrBefore, monthEndFixes, monthEnds, parseJsonExact, parseKrakenOhlcCsv, retryAfterMs, splitKrakenPair, toDecimal,
} from '../src/index.js'
import type { FetchLike, FxProvider } from '../src/index.js'

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8')

interface Recorded { status?: number; body: string; headers?: Record<string, string> }

/** Replays recorded responses by URL substring and keeps a request log. No network. */
function recorded(routes: Record<string, Recorded | Recorded[]>) {
  const calls: { url: string; headers?: Record<string, string> }[] = []
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]))
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers })
    const key = [...queues.keys()].find((k) => url.includes(k))
    if (!key) throw new Error(`Unrecorded request: ${url}`)
    const queue = queues.get(key)!
    const response = queue.length > 1 ? queue.shift()! : queue[0]!
    const status = response.status ?? 200
    return {
      status, ok: status >= 200 && status < 300,
      headers: { get: (name: string) => response.headers?.[name.toLowerCase()] ?? null },
      text: async () => response.body,
    }
  }
  return { fetch, calls }
}

/** Fake clock: sleeping advances time instantly and is recorded. */
function clock() {
  let now = 1_000_000
  const sleeps: number[] = []
  return { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms }, sleeps }
}

describe('decimal helpers', () => {
  it('keeps exact digits and divides with rounding', () => {
    expect(parseJsonExact('{"v":11.00096,"w":1e-7,"x":2.50}')).toEqual({ v: '11.00096', w: '0.0000001', x: '2.5' })
    expect(toDecimal('1.5E3')).toBe('1500')
    expect(toDecimal('-0.000')).toBe('0')
    expect(divide('1', '3')).toBe('0.3333333333')
    expect(divide('2', '3', 4)).toBe('0.6667')
    expect(divide('-11.6', '1.05', 6)).toBe('-11.047619')
    expect(() => divide('1', '0')).toThrow(MarketDataError)
  })
})

describe('Riksbank SWEA client', () => {
  it('lists FX series and fetches observations with provider and direction', async () => {
    const { fetch, calls } = recorded({
      '/Series': { body: fixture('riksbank-series.json') },
      '/Observations/SEKUSDPMI/2025-01-29/2025-02-28': { body: fixture('riksbank-SEKUSDPMI.json') },
    })
    const c = clock()
    const client = new RiksbankClient({ fetch, sleep: c.sleep, now: c.now })
    const series = await client.listFxSeries()
    expect(series.map((s) => [s.seriesId, s.currency, s.seriesClosed])).toEqual([
      ['SEKEURPMI', 'EUR', false], ['SEKUSDPMI', 'USD', false], ['SEKDEMPMI', 'DEM', true],
    ])
    await client.listSeries()
    const toSek = await client.fxRates('USD', '2025-01-29', '2025-02-28')
    expect(toSek[0]).toEqual({ date: '2025-01-29', fromCurrency: 'USD', toCurrency: 'SEK', rate: '10.10101', provider: 'riksbank', direction: 'direct', seriesId: 'SEKUSDPMI' })
    const fromSek = await client.fxRates('USD', '2025-01-29', '2025-02-28', 'fromSek')
    expect(fromSek[0]).toMatchObject({ fromCurrency: 'SEK', toCurrency: 'USD', rate: '0.099000001', direction: 'inverted' })
    expect(calls.map((x) => x.url)).toEqual([
      'https://api.riksbank.se/swea/v1/Series',
      'https://api.riksbank.se/swea/v1/Observations/SEKUSDPMI/2025-01-29/2025-02-28',
      'https://api.riksbank.se/swea/v1/Observations/SEKUSDPMI/2025-01-29/2025-02-28',
    ])
    // Anonymous use spaces calls 12.5 s apart; the series list is cached.
    expect(c.sleeps).toEqual([12_500, 12_500])
  })

  it('sends the key, uses the faster spacing, and waits for Retry-After on 429', async () => {
    const { fetch, calls } = recorded({
      '/Observations/SEKEURPMI': [
        { status: 429, body: '{ "statusCode": 429, "message": "Rate limit is exceeded. Try again in 3 seconds." }', headers: { 'retry-after': '3' } },
        { body: '[{"date":"2025-01-31","value":11.49}]' },
      ],
    })
    const c = clock()
    const client = new RiksbankClient({ fetch, sleep: c.sleep, now: c.now, apiKey: 'test-key' })
    const rates = await client.fetchRates({ currencies: ['EUR', 'SEK'], target: 'SEK', from: '2025-01-31', to: '2025-01-31' })
    expect(rates.map((r) => r.rate)).toEqual(['11.49'])
    expect(calls[0]!.headers?.['Ocp-Apim-Subscription-Key']).toBe('test-key')
    // The 3 s wait already covers the 350 ms keyed spacing.
    expect(c.sleeps).toEqual([3000])
  })

  it('treats 204 and 404 as no data and fails clearly on other errors', async () => {
    const empty = recorded({ '/Observations/SEKUSDPMI': { status: 204, body: '' } })
    expect(await new RiksbankClient({ fetch: empty.fetch, minIntervalMs: 0 }).fxRates('USD', '2025-01-04', '2025-01-05')).toEqual([])
    const missing = recorded({ '/Observations/SEKXYZPMI': { status: 404, body: '' } })
    expect(await new RiksbankClient({ fetch: missing.fetch, minIntervalMs: 0 }).fxRates('XYZ', '2025-01-01', '2025-01-31')).toEqual([])
    const broken = recorded({ '/Observations/': { status: 400, body: 'bad' } })
    await expect(new RiksbankClient({ fetch: broken.fetch, minIntervalMs: 0 }).fxRates('USD', '2025-01-01', '2025-01-31')).rejects.toThrow('HTTP 400')
    await expect(new RiksbankClient({ fetch: broken.fetch }).fetchRates({ currencies: ['USD'], target: 'EUR', from: '2025-01-01', to: '2025-01-02' })).rejects.toThrow(MarketDataError)
    await expect(new RiksbankClient({ fetch: broken.fetch }).observations('SEKUSDPMI', '2025-02-01', '2025-01-01')).rejects.toThrow('Invalid date range')
  })

  it('gives up when the server asks for a longer wait than allowed', async () => {
    const { fetch } = recorded({ '/Observations/': { status: 429, body: 'Rate limit is exceeded. Try again in 600 seconds.' } })
    const c = clock()
    await expect(new RiksbankClient({ fetch, sleep: c.sleep, now: c.now, maxWaitMs: 60_000 }).fxRates('USD', '2025-01-01', '2025-01-31')).rejects.toThrow('Rate limited')
    expect(retryAfterMs(null, 'Try again in 49 seconds.')).toBe(49_000)
  })
})

describe('ECB and Frankfurter fallback', () => {
  it('Frankfurter crosses EUR reference rates to SEK', async () => {
    const { fetch, calls } = recorded({ 'api.frankfurter.dev': { body: fixture('frankfurter-eur.json') } })
    const client = new FrankfurterClient({ fetch, minIntervalMs: 0 })
    const quotes = await client.fetchRates({ currencies: ['USD', 'EUR'], target: 'SEK', from: '2025-01-30', to: '2025-02-03' })
    expect(calls[0]!.url).toBe('https://api.frankfurter.dev/v1/2025-01-30..2025-02-03?base=EUR&symbols=SEK,USD')
    expect(quotes.filter((q) => q.date === '2025-01-31')).toEqual([
      { date: '2025-01-31', fromCurrency: 'USD', toCurrency: 'SEK', rate: '11.0476190476', provider: 'frankfurter', direction: 'cross', via: 'EUR' },
      { date: '2025-01-31', fromCurrency: 'EUR', toCurrency: 'SEK', rate: '11.6', provider: 'frankfurter', direction: 'direct' },
    ])
  })

  it('ECB SDMX CSV gives the same crosses', async () => {
    const { fetch, calls } = recorded({ 'data-api.ecb.europa.eu': { body: fixture('ecb-exr.csv') } })
    const quotes = await new EcbClient({ fetch, minIntervalMs: 0 }).fetchRates({ currencies: ['USD'], target: 'SEK', from: '2025-01-30', to: '2025-01-31' })
    expect(calls[0]!.url).toContain('/data/EXR/D.SEK+USD.EUR.SP00.A?startPeriod=2025-01-30&endPeriod=2025-01-31&format=csvdata')
    expect(quotes.map((q) => [q.date, q.rate, q.provider])).toEqual([['2025-01-30', '11.0576923077', 'ecb'], ['2025-01-31', '11.0476190476', 'ecb']])
  })

  it('falls back per currency and records the provider used', async () => {
    const riks = recorded({
      '/Observations/SEKUSDPMI': { body: fixture('riksbank-SEKUSDPMI.json') },
      '/Observations/SEKEURPMI': { status: 503, body: 'down' },
    })
    const c = clock()
    const riksbank = new RiksbankClient({ fetch: riks.fetch, sleep: c.sleep, now: c.now, maxRetries: 1 })
    const frank = recorded({ 'api.frankfurter.dev': { body: fixture('frankfurter-eur.json') } })
    const frankfurter = new FrankfurterClient({ fetch: frank.fetch, minIntervalMs: 0 })
    const failing: FxProvider = { id: 'ecb', fetchRates: async () => { throw new MarketDataError('offline') } }
    const result = await fetchFxWithFallback([riksbank, frankfurter, failing], { currencies: ['USD', 'EUR', 'SEK'], target: 'SEK', from: '2025-01-29', to: '2025-02-28' })
    expect(result.coverage.USD).toEqual({ provider: 'riksbank', errors: [] })
    expect(result.coverage.EUR).toEqual({ provider: 'frankfurter', errors: [{ provider: 'riksbank', message: 'HTTP 503 from api.riksbank.se' }] })
    expect(result.coverage.SEK).toBeUndefined()
    expect(new Set(result.quotes.map((q) => `${q.fromCurrency}:${q.provider}`))).toEqual(new Set(['USD:riksbank', 'EUR:frankfurter']))
  })

  it('does not ask a provider that has no rates into the target', async () => {
    const riksbank = new RiksbankClient({ fetch: recorded({}).fetch })
    const empty: FxProvider = { id: 'ecb', fetchRates: async () => [] }
    const result = await fetchFxWithFallback([riksbank, empty], { currencies: ['USD'], target: 'EUR', from: '1995-01-01', to: '1995-01-31' })
    // Only "no rows": the refresh reads that as an answer and does not ask again every day.
    expect(result.coverage.USD).toEqual({ errors: [{ provider: 'ecb', message: 'no rows' }] })
  })
})

describe('Kraken OHLC archives', () => {
  it('reads daily candles', () => {
    const result = parseKrakenOhlcCsv(fixture('XBTEUR_1440.csv'), { fileName: 'XBTEUR_1440.csv' })
    expect(result).toMatchObject({ base: 'BTC', quote: 'EUR', intervalMinutes: 1440, warnings: [] })
    expect(result.dailyCloses).toEqual([
      { date: '2025-01-01', base: 'BTC', quote: 'EUR', price: '90500.1', provider: 'kraken', source: 'ohlc-archive' },
      { date: '2025-01-02', base: 'BTC', quote: 'EUR', price: '91500.2', provider: 'kraken', source: 'ohlc-archive' },
      { date: '2025-01-03', base: 'BTC', quote: 'EUR', price: '92500.3', provider: 'kraken', source: 'ohlc-archive' },
    ])
    expect(result.candles[0]).toEqual({ time: 1735689600, open: '90000', high: '91000.5', low: '89000', close: '90500.1', volume: '12.5', trades: 1500 })
  })

  it('takes the last intraday candle of each UTC day and warns on bad rows', () => {
    const result = parseKrakenOhlcCsv(fixture('XXBTZEUR_60.csv'), { fileName: 'C:/archive/XXBTZEUR_60.csv' })
    expect(result.dailyCloses.map((d) => [d.date, d.price])).toEqual([['2025-01-01', '90500'], ['2025-01-02', '90700']])
    expect(result.warnings).toEqual([{ line: 4, message: 'Expected at least 6 columns' }])
    expect(splitKrakenPair('XDGUSD')).toEqual({ base: 'DOGE', quote: 'USD' })
    expect(splitKrakenPair('ETHUSDT')).toEqual({ base: 'ETH', quote: 'USDT' })
    expect(() => parseKrakenOhlcCsv('1,2,3,4,5,6')).toThrow('Pass a pair')
    expect(parseKrakenOhlcCsv('200,1,1,1,1,1\n100,1,1,1,1,1', { pair: 'XBTEUR' }).warnings[0]!.message).toBe('Timestamps are not increasing')
  })
})

describe('month-end selection', () => {
  const quotes = JSON.parse(fixture('riksbank-SEKUSDPMI.json')).map((o: { date: string; value: number }) => ({ date: o.date, rate: String(o.value) }))

  it('picks the latest fix on or before a date', () => {
    expect(latestOnOrBefore(quotes, '2025-02-01')).toEqual({ date: '2025-01-31', rate: '10.30303' })
    expect(latestOnOrBefore(quotes, '2025-01-01')).toBeUndefined()
    expect(monthEnds('2024-11-15', '2025-02-01')).toEqual(['2024-11-30', '2024-12-31', '2025-01-31', '2025-02-28'])
  })

  it('marks missing and stale month ends', () => {
    expect(monthEndFixes(quotes, { from: '2024-12-01', to: '2025-03-31' }, { maxAgeDays: 7 })).toEqual([
      { monthEnd: '2024-12-31', missing: true },
      { monthEnd: '2025-01-31', fix: { date: '2025-01-31', rate: '10.30303' }, ageDays: 0, missing: false },
      { monthEnd: '2025-02-28', fix: { date: '2025-02-28', rate: '10.60606' }, ageDays: 0, missing: false },
      { monthEnd: '2025-03-31', fix: { date: '2025-02-28', rate: '10.60606' }, ageDays: 31, missing: true },
    ])
    const pairs = groupByPair([{ fromCurrency: 'USD', toCurrency: 'SEK', date: '2025-01-31' }, { fromCurrency: 'EUR', toCurrency: 'SEK', date: '2025-01-31' }])
    expect([...pairs.keys()]).toEqual(['USD/SEK', 'EUR/SEK'])
  })

  it('serialises concurrent requests through one spacing queue', async () => {
    const { fetch } = recorded({ 'example.test': { body: 'ok' } })
    const c = clock()
    const http = new PoliteHttp({ fetch, sleep: c.sleep, now: c.now, minIntervalMs: 1000 })
    await Promise.all([http.get('https://example.test/a'), http.get('https://example.test/b'), http.get('https://example.test/c')])
    expect(http.requests).toEqual(['https://example.test/a', 'https://example.test/b', 'https://example.test/c'])
    expect(c.sleeps).toEqual([1000, 1000])
  })
})
