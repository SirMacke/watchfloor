import { ImportParseError, Money, ZERO, daysInMonth, stableFingerprint } from '../shared.js'
import type { DerivedObservationCandidate, NamedMovementCandidate } from './common.js'

/** Last calendar day of every month from `from`'s month to `to`'s month, inclusive. */
export function monthEndsBetween(from: string, to: string): string[] {
  const result: string[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  const endKey = to.slice(0, 7)
  for (let guard = 0; guard < 2400; guard += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    result.push(`${key}-${String(daysInMonth(year, month)).padStart(2, '0')}`)
    if (key >= endKey) return result
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  throw new ImportParseError('Month range is too long')
}

export interface BalanceAnchor {
  accountRef: string
  currency: string
  /** End-of-day balance on this date, including that day's movements. */
  date: string
  amount: string
}

export interface ReconstructOptions {
  from?: string
  to?: string
  /** `cash` uses `cashAmount` when present (eToro free cash); default `amount`. */
  use?: 'amount' | 'cash'
}

function dateRange(dates: readonly string[], anchorDate: string, options: ReconstructOptions) {
  const all = [...dates, anchorDate].sort()
  return { from: options.from ?? all[0]!, to: options.to ?? all[all.length - 1]! }
}

/**
 * Month-end pocket balances rebuilt from one same-scope anchor and continuous movements (plan §6, backfill
 * rule 2). Months after the anchor add movements, months before subtract them. Results are marked
 * `reconstructed`; reconcile them against independent anchors before trusting them.
 */
export function reconstructMonthEndBalances(
  movements: readonly NamedMovementCandidate[], anchor: BalanceAnchor, options: ReconstructOptions = {},
): DerivedObservationCandidate[] {
  const relevant = movements
    .filter((m) => m.accountRef === anchor.accountRef && m.currency === anchor.currency)
    .map((m) => ({ date: m.date, amount: new Money(options.use === 'cash' ? (m.cashAmount ?? m.amount) : m.amount) }))
  const { from, to } = dateRange(relevant.map((m) => m.date), anchor.date, options)
  const base = new Money(anchor.amount)
  return monthEndsBetween(from, to).map((monthEnd) => {
    let value = base
    for (const m of relevant) {
      if (monthEnd > anchor.date && m.date > anchor.date && m.date <= monthEnd) value = value.plus(m.amount)
      if (monthEnd < anchor.date && m.date > monthEnd && m.date <= anchor.date) value = value.minus(m.amount)
    }
    const amount = value.toFixed()
    return {
      kind: 'observation', accountRef: anchor.accountRef, scope: 'pocket', effectiveDate: monthEnd,
      unit: anchor.currency, amount, derivation: 'reconstructed', anchorDate: anchor.date,
      sourceFingerprint: stableFingerprint(['reconstructed', anchor.accountRef, 'pocket', monthEnd, anchor.currency, amount, anchor.date, anchor.amount]),
    }
  })
}

export interface PositionOptions {
  accountRef: string
  /** Holdings at the start of the first movement, keyed like the result units (ISIN, else symbol). */
  opening?: Record<string, string>
  openingDate?: string
  from?: string
  to?: string
}

/** Instrument key used as the position unit: ISIN when known, else the symbol, else the name. */
export function instrumentKey(m: NamedMovementCandidate): string | undefined {
  return m.instrument ? (m.instrument.isin || m.instrument.symbol || m.instrument.name) : undefined
}

/**
 * Month-end quantities per instrument from signed `quantity` on buys, sells and other unit changes.
 * A position that reaches zero is reported once as zero, then dropped.
 */
export function reconstructMonthEndPositions(
  movements: readonly NamedMovementCandidate[], options: PositionOptions,
): DerivedObservationCandidate[] {
  const relevant = movements
    .filter((m) => m.accountRef === options.accountRef && m.quantity !== undefined && instrumentKey(m))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  if (relevant.length === 0 && !options.opening) return []
  const anchorDate = options.openingDate ?? relevant[0]?.date ?? options.from ?? ''
  const { from, to } = dateRange(relevant.map((m) => m.date), anchorDate, options)
  const holdings = new Map<string, typeof ZERO>(Object.entries(options.opening ?? {}).map(([k, v]) => [k, new Money(v)]))
  const reportedZero = new Set<string>()
  const result: DerivedObservationCandidate[] = []
  let index = 0
  for (const monthEnd of monthEndsBetween(from, to)) {
    for (; index < relevant.length && relevant[index]!.date <= monthEnd; index += 1) {
      const m = relevant[index]!
      const key = instrumentKey(m)!
      holdings.set(key, (holdings.get(key) ?? ZERO).plus(m.quantity!))
      reportedZero.delete(key)
    }
    for (const [key, quantity] of [...holdings].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (quantity.isZero()) {
        if (reportedZero.has(key)) continue
        reportedZero.add(key)
      }
      const q = quantity.toFixed()
      result.push({
        kind: 'observation', accountRef: options.accountRef, scope: 'position', effectiveDate: monthEnd, unit: key,
        quantity: q, derivation: 'reconstructed', anchorDate,
        sourceFingerprint: stableFingerprint(['reconstructed', options.accountRef, 'position', monthEnd, key, q, anchorDate]),
      })
    }
  }
  return result
}

/** An instrument held at some month end, described from the latest row that names it. */
export interface HoldingInstrument {
  /** Position unit: ISIN when known, else the symbol, else the name (`instrumentKey`). */
  key: string
  name: string
  isin?: string
  symbol?: string
  /** Currency the trade prices are in. */
  currency: string
  /** `fund` when the name says so or a quantity is fractional; otherwise `security`. */
  kind: 'fund' | 'security'
}

/** The last trade price of an instrument in a month, on that trade's date. */
export interface TradePrice {
  key: string
  date: string
  price: string
  currency: string
}

export interface AccountHoldings {
  accountRef: string
  instruments: HoldingInstrument[]
  /** Month-end positions from `reconstructMonthEndPositions` (scope `position`, unit = `key`). */
  positions: DerivedObservationCandidate[]
  prices: TradePrice[]
}

const FUND_NAME = /fond(?:en)?\b|\bfunds?\b/iu

/**
 * Month-end holdings per account from the trades in a broker file: positions from the first trade to `to`
 * (default the last trade), the instruments behind them, and the last trade price per instrument and month,
 * so the holdings can be valued. Brokerage rows are ignored. Holdings that predate the file are not known.
 */
export function monthEndHoldings(movements: readonly NamedMovementCandidate[], options: { to?: string } = {}): AccountHoldings[] {
  const trades = movements.filter((m) => m.sourceType !== 'Courtage' && m.quantity !== undefined && instrumentKey(m))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return [...new Set(trades.map((m) => m.accountRef))].sort().map((accountRef) => {
    const own = trades.filter((m) => m.accountRef === accountRef)
    const last = own.at(-1)!.date
    const to = options.to && options.to > last ? options.to : last
    const instruments = new Map<string, HoldingInstrument>()
    const prices = new Map<string, TradePrice>()
    for (const m of own) {
      const key = instrumentKey(m)!
      const currency = m.instrument!.currency ?? m.currency
      const fractional = !new Money(m.quantity!).isInteger()
      const before = instruments.get(key)
      instruments.set(key, {
        key, name: m.instrument!.name, ...(m.instrument!.isin ? { isin: m.instrument!.isin } : {}),
        ...(m.instrument!.symbol ? { symbol: m.instrument!.symbol } : {}), currency,
        kind: before?.kind === 'fund' || fractional || FUND_NAME.test(m.instrument!.name) ? 'fund' : 'security',
      })
      if ((m.flowType === 'buy' || m.flowType === 'sell') && m.price && new Money(m.price).gt(0)) {
        prices.set(`${key}|${m.date.slice(0, 7)}`, { key, date: m.date, price: new Money(m.price).toFixed(), currency })
      }
    }
    const positions = reconstructMonthEndPositions(own, { accountRef, to })
    // The month end after the file's last day has not happened when the file is imported, so it would be dropped
    // and the month's trades never shown. The same holdings are also given on the last day itself.
    const lastMonthEnd = positions.at(-1)?.effectiveDate
    if (lastMonthEnd && to < lastMonthEnd) {
      for (const p of positions.filter((x) => x.effectiveDate === lastMonthEnd)) {
        positions.push({ ...p, effectiveDate: to,
          sourceFingerprint: stableFingerprint(['reconstructed', accountRef, 'position', to, p.unit, p.quantity ?? null, p.anchorDate]) })
      }
    }
    return {
      accountRef,
      instruments: [...instruments.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
      positions,
      prices: [...prices.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1)),
    }
  })
}
