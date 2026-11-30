import type { Amount, MonthState, SeriesKey } from '#shared/types/dashboard'
import type { ColumnMonth } from '~/components/charts/MonthlyColumns.vue'

interface SeriesMonthLike { year: number; month: number; state: MonthState; values: Amount[] }

/**
 * A history split into series (holdings of an account, accounts of a class) as `MonthlyColumns` takes it.
 * Only the series that hold something in the months on screen are kept, so the key under the chart never
 * names a colour that is not there. `rows` adds lines to a month's tooltip. Months that are not closed are
 * marked as `useMonthMarks` decides; `stateKey` is the legend entry for them (empty when none shows).
 */
export function useStackedHistory<T extends SeriesMonthLike>(
  all: () => SeriesKey[], shown: () => T[], options: { guides?: number; rows?: (month: T) => ColumnMonth['rows'] } = {},
) {
  const kept = computed(() => all().map((_, index) => index).filter(index => shown().some(month => Number(month.values[index]) !== 0)))
  // A history that holds nothing on screen still names its first series, so the chart is never without a key.
  const indexes = computed(() => kept.value.length ? kept.value : all().length ? [0] : [])
  const series = computed(() => indexes.value.map(index => all()[index]!))
  const marks = useMonthMarks(shown, month => month.values.reduce((sum, value) => sum + Number(value), 0))
  const months = computed<ColumnMonth[]>(() => shown().map(month => ({
    year: month.year, month: month.month, state: month.state, values: indexes.value.map(index => Number(month.values[index] ?? 0)),
    ...(marks.provisional(month) ? { provisional: true } : {}),
    ...(options.rows ? { rows: options.rows(month) } : {}),
  })))
  const guides = computed(() => niceScale(Math.max(1, ...months.value.map(month => month.values.reduce((sum, value) => sum + value, 0))), options.guides ?? 4).marks)
  return { series, months, guides, stateKey: marks.key, status: marks.status }
}
