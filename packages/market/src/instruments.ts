import type { PriceQuote } from './types.js'

/** An instrument to price: its ISIN and the currency its position is quoted in. */
export interface InstrumentRequest {
  isin: string
  /** Quote currency of the instrument as stored (e.g. `SEK`); quotes in another currency are not used. */
  currency: string
  /** Name as stored, to pick between listings of the same ISIN. */
  name?: string
  from: string
  to: string
}

/** Anything that returns daily closes or NAVs of an instrument by ISIN, oldest first. */
export interface InstrumentPriceProvider {
  readonly id: string
  fetchPrices(request: InstrumentRequest): Promise<PriceQuote[]>
}

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/u

/** True for a well-formed ISIN with a valid check digit (ISO 6166, Luhn over the letters as numbers). */
export function isIsin(value: string): boolean {
  if (!ISIN.test(value)) return false
  const digits = [...value].map((c) => (/\d/u.test(c) ? c : String(c.charCodeAt(0) - 55))).join('')
  let sum = 0
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}

/**
 * The quotes a month-end valuation needs: the last quote of each calendar month, and the latest quote overall.
 * Input in any order; output oldest first, one per date.
 */
export function monthEndAndLatest(quotes: readonly PriceQuote[]): PriceQuote[] {
  const sorted = [...quotes].sort((a, b) => a.date.localeCompare(b.date))
  const byMonth = new Map<string, PriceQuote>()
  for (const q of sorted) byMonth.set(q.date.slice(0, 7), q)
  const kept = new Map([...byMonth.values()].map((q) => [q.date, q]))
  const latest = sorted.at(-1)
  if (latest) kept.set(latest.date, latest)
  return [...kept.values()].sort((a, b) => a.date.localeCompare(b.date))
}
