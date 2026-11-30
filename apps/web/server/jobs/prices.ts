/**
 * Market prices for held funds and exchange-traded products by ISIN (opt-in, `WATCHFLOOR_PRICE_PROVIDERS`). For each
 * instrument a position row names with a quantity, the providers are asked in order for daily prices from the month
 * it was first held until today (or until the month it was last held); the first one that answers is used, and the
 * last price of each month is stored in `price` with that provider. Holdings are then valued at the newest price on
 * or before a month end, whatever its source, so a trade price stays the fallback for months no provider covers.
 * Idempotent: a price already stored for the same instrument, unit, provider and date is skipped.
 */
import { heldInstruments, insertPrices, latestPriceDates, type Database } from '@watchfloor/db'
import { createInstrumentPriceProviders, isIsin, monthEndAndLatest, type InstrumentPriceProvider } from '@watchfloor/market'
import { marketHttp } from './fx'

/** `WATCHFLOOR_PRICE_PROVIDERS`: comma-separated provider ids in the order they are asked (`dnb-am`, `avanza`); empty = off. */
export function priceProviderIds(env: Record<string, string | undefined> = process.env) {
  return (env.WATCHFLOOR_PRICE_PROVIDERS ?? '').split(',').map(id => id.trim().toLowerCase()).filter(Boolean)
}
export const instrumentPriceProviders = () => createInstrumentPriceProviders(priceProviderIds(), marketHttp())

export interface PriceSyncOptions {
  /** `YYYY-MM-DD` in the instance timezone. */
  today: string
  providers: InstrumentPriceProvider[]
  /** `refresh`: from a week before the latest stored price of the provider; `backfill`: from the first held month. */
  mode?: 'backfill' | 'refresh'
}

export interface PriceSyncResult {
  [key: string]: unknown
  instruments: number
  inserted: number
  skipped: number
  /** Provider used per instrument name, or null when none had prices. */
  providers: Record<string, string | null>
  errors: Record<string, string[]>
}

function addDays(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const monthEnd = (date: string) => {
  const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0))
  return d.toISOString().slice(0, 10)
}

export async function syncInstrumentPrices(db: Database, options: PriceSyncOptions): Promise<PriceSyncResult> {
  const result: PriceSyncResult = { instruments: 0, inserted: 0, skipped: 0, providers: {}, errors: {} }
  if (!options.providers.length) return result
  const held = (await heldInstruments(db)).filter(i => isIsin(i.symbol) && i.kind !== 'crypto' && i.kind !== 'token')
  const latest = new Map(await Promise.all(options.providers.map(async p => [p.id, await latestPriceDates(db, p.id)] as const)))
  for (const instrument of held) {
    result.instruments += 1
    const label = `${instrument.name} (${instrument.symbol})`
    const end = instrument.stillHeld ? options.today : [monthEnd(instrument.to), options.today].sort()[0]!
    const first = instrument.from.slice(0, 7) + '-01'
    result.providers[label] = null
    for (const provider of options.providers) {
      const known = latest.get(provider.id)?.get(instrument.id)
      const from = options.mode !== 'backfill' && known ? [addDays(known, -7), first].sort().at(-1)! : first
      if (from > end) { result.providers[label] = provider.id; break }
      try {
        const quotes = (await provider.fetchPrices({ isin: instrument.symbol, currency: instrument.quoteUnit, name: instrument.name, from, to: end }))
          .filter(q => q.quote === instrument.quoteUnit && q.date >= from && q.date <= end)
        if (!quotes.length) continue
        const stored = await insertPrices(db, monthEndAndLatest(quotes).map(q => ({
          instrumentId: instrument.id, effectiveDate: q.date, provider: provider.id, unit: q.quote, amount: q.price,
        })))
        result.inserted += stored.inserted
        result.skipped += stored.skipped
        result.providers[label] = provider.id
        break
      } catch (error) {
        // Provider errors name a host and a status, never amounts or keys.
        (result.errors[label] ??= []).push(`${provider.id}: ${(error as Error).message.slice(0, 200)}`)
      }
    }
  }
  return result
}
