import type { LoanBookCandidate } from './common.js'
import { monthEndsBetween } from './reconstruct.js'

/** A loan book after the last row of a day: uninvested cash and principal at cost, as decimal strings. */
export interface LoanBookDay {
  cash: string
  principal: string
}

/**
 * The loan book at every month end from the first day to the last, and on the last day itself, from the state
 * after each day with rows (`days`, any order). A month end takes the latest day on or before it. Days after the
 * last row are not known, so no month end after the last day is emitted.
 */
export function loanBookPoints(accountRef: string, currency: string, days: ReadonlyMap<string, LoanBookDay>): LoanBookCandidate[] {
  const dates = [...days.keys()].sort()
  if (!dates.length) return []
  const last = dates.at(-1)!
  const out: LoanBookCandidate[] = []
  let index = 0
  for (const monthEnd of monthEndsBetween(dates[0]!, last)) {
    if (monthEnd > last) break
    while (index + 1 < dates.length && dates[index + 1]! <= monthEnd) index += 1
    out.push({ accountRef, date: monthEnd, currency, ...days.get(dates[index]!)! })
  }
  if (out.at(-1)?.date !== last) out.push({ accountRef, date: last, currency, ...days.get(last)! })
  return out
}
