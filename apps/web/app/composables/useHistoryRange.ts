import type { MonthRef } from '#shared/utils/format'

const STEPS = [[12, '1Y'], [36, '3Y'], [60, '5Y'], [120, '10Y']] as const
const NOTES: Record<number, string> = { 1: '', 3: 'Quarter-ends', 6: 'Half-year ends', 12: 'Year-ends' }

/**
 * Range control for a monthly history chart. The ranges follow the data: each of 1Y, 3Y, 5Y and 10Y that
 * the history is longer than, then All. A range too long for one column per month is drawn from quarter-,
 * half-year- or year-ends (the latest month is always kept), and `note` says which.
 *
 * The chart opens on the last `initial` months. When `empty` says none of them holds anything (an account
 * that was emptied or closed before), it opens on All instead: its history is then the only thing to show.
 */
export function useHistoryRange<T extends MonthRef>(history: () => T[], options: { initial?: number; columns?: number; empty?: (month: T) => boolean } = {}) {
  const { initial = 36, columns = 72, empty } = options
  const ranges = computed(() => [
    ...STEPS.filter(([months]) => history().length > months).map(([value, label]) => ({ value: value as number, label })),
    { value: 0, label: 'All' },
  ])
  /** Months shown; 0 = all of them. */
  const range = ref(history().length > initial && !(empty && history().slice(-initial).every(empty)) ? initial : 0)
  const span = computed(() => range.value ? history().slice(-range.value) : history())
  const stride = computed(() => [1, 3, 6, 12].find(step => span.value.length / step <= columns) ?? 12)
  const months = computed(() => stride.value === 1 ? span.value
    : span.value.filter((month, index) => index === span.value.length - 1 || month.month % stride.value === 0))
  const note = computed(() => NOTES[stride.value] ?? '')
  return { ranges, range, months, note }
}
