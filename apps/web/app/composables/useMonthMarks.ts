import type { MarkedMonth } from '~/utils/monthMarks'

/**
 * `monthMarks` for the months a chart shows now: which are drawn as provisional, the legend entry for them
 * (`key`, empty when no such column is on screen) and the word for a month's detail (D-0037).
 */
export function useMonthMarks<T extends MarkedMonth>(shown: () => T[], total: (month: T) => number) {
  const marks = computed(() => monthMarks(shown(), total))
  return {
    provisional: (month: MarkedMonth) => marks.value.provisional(month),
    key: computed(() => marks.value.key),
    status: (month: MarkedMonth) => marks.value.status(month),
  }
}
