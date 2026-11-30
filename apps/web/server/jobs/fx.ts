/**
 * FX history for every currency in use, into `fx_rate` with the provider recorded (plan §5.2). Riksbank first,
 * then Frankfurter and the ECB Data Portal, currency by currency (`fetchFxWithFallback`). Idempotent: a fix already
 * stored for the same pair, provider and date is skipped.
 *
 * - **Backfill:** from the first day of the month of the earliest observation or movement to today.
 * - **Refresh:** from a week before the latest stored fix per currency (catches late publications), or from the
 *   earliest month for a currency that has none yet.
 */
import {
  currenciesInUse, earliestEvidenceDate, insertFxRates, latestFxDates, type Database,
} from '@watchfloor/db'
import { createFxProviders, fetchFxWithFallback, isFiatCurrency, type FetchLike, type FxProvider } from '@watchfloor/market'

export interface FxSyncOptions {
  mode: 'backfill' | 'refresh'
  /** Reporting currency every rate converts into. */
  target: string
  /** `YYYY-MM-DD` in the instance timezone. */
  today: string
  providers: FxProvider[]
}

export interface FxSyncResult {
  [key: string]: unknown
  mode: FxSyncOptions['mode']
  currencies: string[]
  from: string | null
  to: string
  inserted: number
  skipped: number
  /** Provider used per currency, or null when none returned rows. */
  providers: Record<string, string | null>
  errors: Record<string, string[]>
}

function addDays(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export async function syncFx(db: Database, options: FxSyncOptions): Promise<FxSyncResult> {
  const { target, today } = options
  const currencies = (await currenciesInUse(db)).filter(c => c !== target && isFiatCurrency(c))
  const earliest = await earliestEvidenceDate(db)
  const result: FxSyncResult = { mode: options.mode, currencies, from: null, to: today, inserted: 0, skipped: 0, providers: {}, errors: {} }
  if (!earliest || !currencies.length) return result
  const start = earliest.slice(0, 7) + '-01'
  const latest = options.mode === 'refresh' ? await latestFxDates(db, target) : new Map<string, string>()
  // Currencies that start on the same day share one provider request.
  const byStart = new Map<string, string[]>()
  for (const c of currencies) {
    const known = latest.get(c)
    const from = known ? [addDays(known, -7), start].sort().at(-1)! : start
    if (from > today) continue
    byStart.set(from, [...(byStart.get(from) ?? []), c])
  }
  result.from = [...byStart.keys()].sort()[0] ?? null
  for (const [from, group] of [...byStart].sort(([a], [b]) => a.localeCompare(b))) {
    const fetched = await fetchFxWithFallback(options.providers, { currencies: group, target, from, to: today })
    const stored = await insertFxRates(db, fetched.quotes.map(q => ({
      base: q.fromCurrency, quote: q.toCurrency, effectiveDate: q.date, provider: q.provider, rate: q.rate,
    })))
    result.inserted += stored.inserted
    result.skipped += stored.skipped
    for (const [currency, coverage] of Object.entries(fetched.coverage)) {
      result.providers[currency] = coverage.provider ?? null
      if (coverage.errors.length) result.errors[currency] = coverage.errors.map(e => `${e.provider}: ${e.message}`)
    }
  }
  return result
}

// ─── Provider configuration ──────────────────────────────────────────────────

interface MarketConfig { fetch?: FetchLike, sleep?: (ms: number) => Promise<void> }
const KEY = Symbol.for('watchfloor.market')
const config = ((globalThis as Record<symbol, unknown>)[KEY] ??= {}) as MarketConfig

/** Tests inject a recorded fetch and a no-op sleep; production uses the global fetch. */
export function configureMarket(next: MarketConfig) {
  Object.assign(config, next)
}

/** The injected fetch and sleep (tests), for every market-data client. */
export const marketHttp = () => ({ ...(config.fetch ? { fetch: config.fetch } : {}), ...(config.sleep ? { sleep: config.sleep } : {}) })

/** Riksbank, Frankfurter, ECB; `WATCHFLOOR_RIKSBANK_API_KEY` lifts the anonymous rate limit. */
export const fxProviders = () => createFxProviders({
  ...(config.fetch ? { fetch: config.fetch } : {}), ...(config.sleep ? { sleep: config.sleep } : {}),
  ...(process.env.WATCHFLOOR_RIKSBANK_API_KEY ? { riksbankApiKey: process.env.WATCHFLOOR_RIKSBANK_API_KEY } : {}),
})
