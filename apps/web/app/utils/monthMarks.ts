import type { MonthState } from '#shared/types/dashboard'
import { monthKey } from '../../shared/utils/format'

export interface MarkedMonth { year: number; month: number; state?: MonthState }

/**
 * Which months of an account chart are drawn as provisional, and what the chart's key calls them (D-0037).
 *
 * A column is drawn apart only when that tells months apart:
 * - the month in progress (the last one on screen, while it is open) always, because its value is not a
 *   month-end yet;
 * - a finished month that is not closed, when the months on screen also hold closed ones. Where nothing on
 *   screen is closed, every month is equally provisional and marking all of them would say nothing.
 *
 * `key` is the legend entry: empty when no marked month has a column to see (`total` is what it holds),
 * "Month in progress" when only that one is marked, else "Not closed yet". `status` is the word for a month's
 * detail.
 */
export function monthMarks<T extends MarkedMonth>(shown: readonly T[], total: (month: T) => number) {
  const last = shown.at(-1)
  const inProgress = (month: MarkedMonth) => month.state === 'open' && last !== undefined && monthKey(month) === monthKey(last)
  const mixed = shown.some(month => month.state !== 'open')
  const provisional = (month: MarkedMonth) => month.state === 'open' && (mixed || inProgress(month))
  const marked = shown.filter(month => provisional(month) && total(month) > 0)
  const key = !marked.length ? '' : marked.every(inProgress) ? 'Month in progress' : 'Not closed yet'
  const status = (month: MarkedMonth) => month.state === 'open' ? (inProgress(month) ? 'In progress' : 'Not closed')
    : month.state === 'backfill' ? 'Backfilled' : 'Closed'
  return { provisional, key, status }
}
