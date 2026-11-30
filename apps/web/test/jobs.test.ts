import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, schema, type Client } from '@watchfloor/db'
import type { FetchLike } from '@watchfloor/market'
import type { InstrumentsResponse, JobRun, JobsResponse, ManualPriceResult } from '../shared/types/imports'
import type { CreatedResponse } from '../shared/types/write'
import { configureMarket } from '../server/jobs/fx'
import { waitForJob } from '../server/jobs/runner'
import { refreshTime, schedulerEnabled } from '../server/jobs/scheduler'
import { harness } from './harness'

// No network: a fake fetch answers like Riksbank (EUR only) and Frankfurter (everything else). Rates are invented.
const requests: string[] = []
const days = (from: string, to: string) => {
  const out: string[] = []
  for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10))
  }
  return out
}
const response = (status: number, body: string) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => body })
const fakeFetch: FetchLike = async (url) => {
  requests.push(url)
  const riks = /\/Observations\/SEK([A-Z]{3})PMI\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(url)
  if (riks) {
    if (riks[1] !== 'EUR') return response(404, '')
    return response(200, JSON.stringify(days(riks[2]!, riks[3]!).map(date => ({ date, value: '11.5' }))))
  }
  const frank = /frankfurter\.dev\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR&symbols=(.+)$/.exec(url)
  if (frank) {
    const symbols = frank[3]!.split(',')
    const rates = Object.fromEntries(days(frank[1]!, frank[2]!).map(date => [date, Object.fromEntries(symbols.map(s => [s, s === 'SEK' ? 11.5 : 1.25]))]))
    return response(200, JSON.stringify({ base: 'EUR', rates }))
  }
  const nav = /anevis-solutions\.com\/dnb\/([A-Z0-9]{12})-webreport\.json$/.exec(url)
  if (nav?.[1] === FUND) {
    const data = days('2024-12-20', '2025-03-07').map((date, i) => [date, 100 + i / 4])
    return response(200, JSON.stringify({ lineChartData: [{ elementName: 'priceLineChart', additionalData: { currency: 'SEK' }, series: [{ data }] }] }))
  }
  return response(404, '')
}
/** An invented fund ISIN (valid check digit). */
const FUND = 'SE00000000F0'

let client: Client
const { call, ok } = harness(() => client, Date.parse('2025-03-10T09:00:00Z'))

beforeAll(async () => {
  configureMarket({ fetch: fakeFetch, sleep: async () => {} })
  client = createClient({ memory: true })
  await client.migrate()
  const person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
  for (const [name, currency] of [['Euro account', 'EUR'], ['Dollar account', 'USD']] as const) {
    const id = (await ok<CreatedResponse>('POST', '/api/accounts', { name, type: 'current', holderId: person, institutionName: 'Example',
      reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2025-01-01', mode: 'total', currencies: [currency] })).id
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-01', date: '2025-01-15', balance: '100', currency })
  }
}, 120_000)
afterAll(() => client?.close())

const run = async (url: string) => (await waitForJob((await ok<JobRun>('POST', url, {})).id))!

describe('market-data jobs', () => {
  it('FX backfill covers every currency in use from the earliest month, Riksbank first; re-running inserts nothing', async () => {
    const done = await run('/api/jobs/fx-backfill')
    expect(done).toMatchObject({ state: 'done', kind: 'fx-backfill' })
    expect(done.result).toMatchObject({ currencies: ['EUR', 'USD'], from: '2025-01-01', inserted: expect.any(Number),
      providers: { EUR: 'riksbank', USD: 'frankfurter' } })
    const rows = await client.db.select().from(schema.fxRate)
    expect(rows.filter(r => r.base === 'EUR').every(r => r.provider === 'riksbank' && r.quote === 'SEK')).toBe(true)
    const usd = rows.filter(r => r.base === 'USD')
    expect(usd.every(r => r.provider === 'frankfurter' && Number(r.rate) === 9.2)).toBe(true) // 11.5 SEK/EUR ÷ 1.25 USD/EUR
    expect(rows.map(r => r.effectiveDate).sort()[0]).toBe('2025-01-01')
    expect(requests.some(u => u.includes('SEKUSDPMI'))).toBe(true)

    const again = await run('/api/jobs/fx-backfill')
    expect(again.result).toMatchObject({ inserted: 0 })
    expect(await client.db.select().from(schema.fxRate)).toHaveLength(rows.length)
  })

  it('FX refresh asks only for the last week before the latest fix', async () => {
    requests.length = 0
    const done = await run('/api/jobs/fx-refresh')
    expect(done.state).toBe('done')
    expect(done.result).toMatchObject({ mode: 'refresh', inserted: 0 })
    expect(requests.every(u => !u.includes('2025-01-01'))).toBe(true)
    const jobs = await ok<JobsResponse>('GET', '/api/jobs')
    expect(jobs.runs.map(r => r.kind).slice(0, 3)).toEqual(['fx-refresh', 'fx-backfill', 'fx-backfill'])
    expect(jobs.scheduler).toMatchObject({ enabled: false, time: '17:30' })
  })

  it('Kraken archive: daily closes into price, idempotent', async () => {
    const file = join(import.meta.dirname, '../../../packages/market/test/fixtures/XBTEUR_1440.csv')
    const body = { fileName: 'XBTEUR_1440.csv', content: readFileSync(file).toString('base64') }
    const first = await ok<JobRun>('POST', '/api/jobs/kraken', body)
    expect(first).toMatchObject({ state: 'done', result: { base: 'BTC', quote: 'EUR', inserted: expect.any(Number) } })
    expect((first.result as { inserted: number }).inserted).toBeGreaterThan(0)
    const [btc] = (await client.db.select().from(schema.instrument)).filter(i => i.symbol === 'BTC')
    expect(btc).toMatchObject({ kind: 'crypto', quoteUnit: 'EUR' })
    const prices = (await client.db.select().from(schema.price)).filter(p => p.instrumentId === btc!.id)
    expect(prices.every(p => p.provider === 'kraken' && p.unit === 'EUR')).toBe(true)
    const second = await ok<JobRun>('POST', '/api/jobs/kraken', body)
    expect(second.result).toMatchObject({ inserted: 0 })
  })

  it('fund prices: off unless a provider is named; month ends and the latest NAV of held funds; idempotent', async () => {
    const person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Fund Holder', kind: 'person' })).id
    const isk = (await ok<CreatedResponse>('POST', '/api/accounts', { name: 'Fund ISK', type: 'isk', holderId: person, institutionName: 'Example',
      reportingClass: 'broker', liquidityTier: 'days', freshnessDays: 45, openedOn: '2025-01-01', mode: 'components', currencies: ['SEK'] })).id
    await ok('POST', `/api/accounts/${isk}/values`, { month: '2025-01', date: '2025-01-10', pockets: [{ currency: 'SEK', amount: '0' }],
      holdings: [{ symbol: FUND, name: 'Exempelfond', kind: 'fund', quantity: '10', price: '90', priceCurrency: 'SEK' }] })
    delete process.env.WATCHFLOOR_PRICE_PROVIDERS
    expect((await call('POST', '/api/jobs/price-backfill', {})).status).toBe(409)

    process.env.WATCHFLOOR_PRICE_PROVIDERS = 'avanza, dnb-am'
    try {
      const done = await run('/api/jobs/price-backfill')
      // Avanza has no such fund (the fake answers 404); the fund company's NAV feed does.
      expect(done).toMatchObject({ state: 'done', kind: 'price-backfill', result: { instruments: 1, inserted: 3, providers: { [`Exempelfond (${FUND})`]: 'dnb-am' } } })
      const stored = (await client.db.select().from(schema.price)).filter(p => p.provider === 'dnb-am')
      expect(stored.map(p => [p.effectiveDate, Number(p.amount), p.unit]).sort()).toEqual([['2025-01-31', 107.5, 'SEK'], ['2025-02-28', 112.5, 'SEK'], ['2025-03-07', 113.75, 'SEK']])
      expect((await run('/api/jobs/price-refresh')).result).toMatchObject({ inserted: 0 })
    } finally {
      delete process.env.WATCHFLOOR_PRICE_PROVIDERS
    }
    const listed = await ok<InstrumentsResponse>('GET', '/api/instruments')
    const fund = listed.instruments.find(i => i.symbol === FUND)!
    expect(fund).toMatchObject({ name: 'Exempelfond', currency: 'SEK', held: true, heldFrom: '2025-01-10', price: { date: '2025-03-07', provider: 'dnb-am' } })

    // By hand: a correction for the same day is a new row; the same figure again stores nothing.
    const url = `/api/instruments/${fund.id}/prices`
    expect(await ok<ManualPriceResult>('POST', url, { date: '2025-03-10', price: '118' })).toMatchObject({ inserted: true, corrected: false, currency: 'SEK' })
    expect(await ok<ManualPriceResult>('POST', url, { date: '2025-03-10', price: '118.00' })).toMatchObject({ inserted: false })
    expect(await ok<ManualPriceResult>('POST', url, { date: '2025-03-10', price: '118.5' })).toMatchObject({ inserted: true, corrected: true })
    expect((await call('POST', url, { date: '2025-03-10', price: '1', currency: 'EUR' })).status).toBe(400)
    expect((await call('POST', url, { date: '2025-04-01', price: '1' })).status).toBe(400)
    expect((await call('POST', '/api/instruments/nope/prices', { date: '2025-03-01', price: '1' })).status).toBe(404)
    expect((await ok<InstrumentsResponse>('GET', '/api/instruments')).instruments.find(i => i.id === fund.id)!.price)
      .toEqual({ date: '2025-03-10', amount: '118.5', currency: 'SEK', provider: 'manual' })
  })

  it('scheduler is off unless enabled; the refresh time is validated', () => {
    expect(schedulerEnabled({})).toBe(false)
    expect(schedulerEnabled({ WATCHFLOOR_SCHEDULER: '1' })).toBe(true)
    expect(refreshTime({ WATCHFLOOR_FX_REFRESH_AT: '25:00' })).toBe('17:30')
    expect(refreshTime({ WATCHFLOOR_FX_REFRESH_AT: '06:15' })).toBe('06:15')
  })
})
