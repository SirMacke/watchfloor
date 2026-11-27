import { MarketDataError } from './decimal.js'

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function dayNumber(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new MarketDataError(`Invalid date: ${date}`)
  return Math.round(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000)
}

/** Last calendar day of every month from `from`'s month to `to`'s month. */
export function monthEnds(from: string, to: string): string[] {
  const result: string[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  for (let guard = 0; guard < 2400; guard += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    result.push(`${key}-${String(daysInMonth(year, month)).padStart(2, '0')}`)
    if (key >= to.slice(0, 7)) return result
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  throw new MarketDataError('Month range is too long')
}

/** The item with the latest `date` on or before `date` (binary search; input need not be sorted). */
export function latestOnOrBefore<T extends { date: string }>(items: readonly T[], date: string): T | undefined {
  const sorted = [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let lo = 0
  let hi = sorted.length - 1
  let found: T | undefined
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid]!.date <= date) { found = sorted[mid]; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

export interface MonthEndFix<T> {
  monthEnd: string
  fix?: T
  /** Days between the fix and the month end. */
  ageDays?: number
  /** True when no fix exists or it is older than `maxAgeDays`. */
  missing: boolean
}

/**
 * For each month end, the latest fix on or before it (plan §5.2: "latest Riksbank fix on or before
 * cutoff"). A fix older than `maxAgeDays` (default 7, enough for Easter and Christmas) counts as missing,
 * so the month is marked incomplete instead of silently using a stale rate.
 */
export function monthEndFixes<T extends { date: string }>(
  items: readonly T[], range: { from: string; to: string } | readonly string[], options: { maxAgeDays?: number } = {},
): MonthEndFix<T>[] {
  const maxAge = options.maxAgeDays ?? 7
  const ends = Array.isArray(range) ? [...range] as string[] : monthEnds((range as { from: string }).from, (range as { to: string }).to)
  const sorted = [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return ends.map((monthEnd) => {
    const fix = latestOnOrBefore(sorted, monthEnd)
    if (!fix) return { monthEnd, missing: true }
    const ageDays = dayNumber(monthEnd) - dayNumber(fix.date)
    return { monthEnd, fix, ageDays, missing: ageDays > maxAge }
  })
}

/** Groups FX quotes by `from→to` pair, e.g. to pick month ends per currency. */
export function groupByPair<T extends { fromCurrency: string; toCurrency: string }>(quotes: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const q of quotes) {
    const key = `${q.fromCurrency}/${q.toCurrency}`
    groups.set(key, [...(groups.get(key) ?? []), q])
  }
  return groups
}
