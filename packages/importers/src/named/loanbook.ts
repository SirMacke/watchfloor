import { Money } from '../shared.js'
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
    out.push({ accountRef, date: monthEnd, currency, ...nonNegative(days.get(dates[index]!)!) })
  }
  if (out.at(-1)?.date !== last) out.push({ accountRef, date: last, currency, ...nonNegative(days.get(last)!) })
  return out
}

/**
 * A platform that rounds each repayment's principal split can leave cash or principal a few hundredths below zero
 * in a complete history. Neither can be negative, so the dip is taken from the other figure: the book's total stays.
 */
function nonNegative(day: LoanBookDay): LoanBookDay {
  const cash = new Money(day.cash)
  const principal = new Money(day.principal)
  const total = cash.plus(principal)
  if (total.isNegative()) return { cash: '0', principal: '0' }
  if (cash.isNegative()) return { cash: '0', principal: total.toFixed() }
  if (principal.isNegative()) return { cash: total.toFixed(), principal: '0' }
  return day
}
