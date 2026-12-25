/**
 * FX history for every currency in use, into `fx_rate` with the provider recorded (plan §5.2). Riksbank first,
 * then Frankfurter and the ECB Data Portal, currency by currency (`fetchFxWithFallback`). Idempotent: a fix already
 * stored for the same pair, provider and date is skipped.
 *
 * - **Backfill:** from the first day of the month of the earliest observation or movement to today.
 * - **Refresh:** from a week before the latest stored fix per currency (catches late publications), or from the
 *   earliest month for a currency that has none yet. When older history was added since, also from its first month
 *   to the first stored fix.
 */
import {
  currenciesInUse, earliestEvidenceDate, insertFxRates, storedFxRange, type Database,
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

/**
 * What was asked about the months before the first stored fix, and answered, as `currency|target|first day`. What is
 * still missing after that does not exist (the ECB starts in 1999), so it is not asked for again until a restart.
 */
const answered = new WeakMap<Database, Set<string>>()
/** The first fix of a month can be some days in (New Year, weekends). */
const FIRST_FIX_DAYS = 7

export async function syncFx(db: Database, options: FxSyncOptions): Promise<FxSyncResult> {
  const { target, today } = options
  const currencies = (await currenciesInUse(db)).filter(c => c !== target && isFiatCurrency(c))
  const earliest = await earliestEvidenceDate(db)
  const result: FxSyncResult = { mode: options.mode, currencies, from: null, to: today, inserted: 0, skipped: 0, providers: {}, errors: {} }
  if (!earliest || !currencies.length) return result
  const start = earliest.slice(0, 7) + '-01'
  const stored = options.mode === 'refresh' ? await storedFxRange(db, target) : new Map<string, { first: string, last: string }>()
  const done = answered.get(db) ?? new Set<string>()
  answered.set(db, done)
  // Currencies that need the same days share one provider request.
  const windows = new Map<string, { from: string, to: string, currencies: string[] }>()
  const ask = (currency: string, from: string, to: string) => {
    if (from > to) return
    const key = `${from}|${to}`
    windows.set(key, { from, to, currencies: [...(windows.get(key)?.currencies ?? []), currency] })
  }
  for (const c of currencies) {
    const known = stored.get(c)
    if (known && known.first > addDays(start, FIRST_FIX_DAYS) && !done.has(`${c}|${target}|${start}`)) ask(c, start, addDays(known.first, -1))
    ask(c, known ? [addDays(known.last, -7), start].sort().at(-1)! : start, today)
  }
  const ordered = [...windows.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  result.from = ordered[0]?.from ?? null
  for (const { from, to, currencies: group } of ordered) {
    const fetched = await fetchFxWithFallback(options.providers, { currencies: group, target, from, to })
    const inserted = await insertFxRates(db, fetched.quotes.map(q => ({
      base: q.fromCurrency, quote: q.toCurrency, effectiveDate: q.date, provider: q.provider, rate: q.rate,
    })))
    result.inserted += inserted.inserted
    result.skipped += inserted.skipped
    for (const [currency, coverage] of Object.entries(fetched.coverage)) {
      if (to !== today && (coverage.provider || coverage.errors.every(e => e.message === 'no rows'))) done.add(`${currency}|${target}|${start}`)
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

/** Riksbank, Frankfurter, ECB; `WATCHFLOOR_RIKSBANK_API_KEY` lifts the anonymous rate limit. */
export const fxProviders = () => createFxProviders({
  ...(config.fetch ? { fetch: config.fetch } : {}), ...(config.sleep ? { sleep: config.sleep } : {}),
  ...(process.env.WATCHFLOOR_RIKSBANK_API_KEY ? { riksbankApiKey: process.env.WATCHFLOOR_RIKSBANK_API_KEY } : {}),
})
