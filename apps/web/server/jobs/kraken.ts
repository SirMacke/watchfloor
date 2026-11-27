/**
 * Crypto daily closes from Kraken's downloadable OHLCVT archive (`XBTEUR_1440.csv`, any interval) into `price`,
 * provider `kraken`. The base asset is matched to instruments by symbol (BTC, ETH, …); when none exists, a
 * crypto instrument quoted in the archive's currency is created. Idempotent per instrument, unit and date.
 */
import { ensureInstrument, insertPrices, instrumentsBySymbol, type Database } from '@watchfloor/db'
import { parseKrakenOhlcCsv } from '@watchfloor/market'

export interface KrakenImportResult {
  [key: string]: unknown
  base: string
  quote: string
  days: number
  from: string | null
  to: string | null
  instruments: string[]
  inserted: number
  skipped: number
  warnings: number
}

export async function importKrakenArchive(db: Database, text: string, options: { fileName?: string, pair?: string }): Promise<KrakenImportResult> {
  const parsed = parseKrakenOhlcCsv(text, options)
  const closes = parsed.dailyCloses
  let instruments = (await instrumentsBySymbol(db, [parsed.base])).filter(i => i.kind === 'crypto')
  if (!instruments.length) instruments = [await ensureInstrument(db, { symbol: parsed.base, name: parsed.base, kind: 'crypto', quoteUnit: parsed.quote })]
  const stored = await insertPrices(db, instruments.flatMap(i => closes.map(q => ({
    instrumentId: i.id, effectiveDate: q.date, provider: q.provider, unit: q.quote, amount: q.price,
  }))))
  return {
    base: parsed.base, quote: parsed.quote, days: closes.length, from: closes[0]?.date ?? null, to: closes.at(-1)?.date ?? null,
    instruments: instruments.map(i => i.id), inserted: stored.inserted, skipped: stored.skipped, warnings: parsed.warnings.length,
  }
}
