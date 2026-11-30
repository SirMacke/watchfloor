import type { MonthState } from '#shared/types/dashboard'
import { monthKey } from '../../shared/utils/format'

export interface MarkedMonth { year: number; month: number; state?: MonthState }

export interface MonthMarkOptions {
  /**
   * False for a chart of finished months only (Cash flow): its last month is not the one in progress, so no month
   * is marked or named as that.
   */
  current?: boolean
}

/**
 * Which months of a chart are drawn as provisional, what the chart's key calls them, and the word a month's
 * detail carries (D-0037, D-0038). One rule for every chart of months: account pages, class pages, the Overview
 * and Cash flow.
 *
 * A month is set apart only when that tells months apart:
 * - the month in progress (the last one on screen, while it is open) always, because its value is not a
 *   month-end yet;
 * - a finished month that is not closed, when the months on screen also hold closed ones. Where nothing on
 *   screen is closed, every month is equally provisional and marking all of them would say nothing.
 *
 * `key` is the legend entry: empty when no marked month has a column to see (`total` is what it holds),
 * "Month in progress" when only that one is marked, else "Not closed yet". `status` is the word for a month's
 * detail, and follows the same rule: "Not closed" only next to closed months, and no word at all for a finished
 * month where nothing on screen is closed.
 */
export function monthMarks<T extends MarkedMonth>(shown: readonly T[], total: (month: T) => number, options: MonthMarkOptions = {}) {
  const last = options.current === false ? undefined : shown.at(-1)
  const inProgress = (month: MarkedMonth) => month.state === 'open' && last !== undefined && monthKey(month) === monthKey(last)
  const mixed = shown.some(month => month.state !== 'open')
  const provisional = (month: MarkedMonth) => month.state === 'open' && (mixed || inProgress(month))
  const marked = shown.filter(month => provisional(month) && total(month) > 0)
  const key = !marked.length ? '' : marked.every(inProgress) ? 'Month in progress' : 'Not closed yet'
  const status = (month: MarkedMonth) => month.state === 'open' ? (inProgress(month) ? 'In progress' : mixed ? 'Not closed' : '')
    : month.state === 'backfill' ? 'Backfilled' : 'Closed'
  return { provisional, key, status }
}
