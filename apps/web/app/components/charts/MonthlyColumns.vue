<script setup lang="ts">
import type { MonthState, SeriesKey } from '#shared/types/dashboard'
import type { MonthMark } from './MonthPlot.vue'

/**
 * Monthly column plot in single-series or stacked mode, with month selection.
 * Used for broker value, coin split, P2P value and interest, class pages and bank pockets.
 */
export interface ColumnMonth {
  year: number
  month: number
  state?: MonthState
  values: number[]
  /**
   * How much of the column, from the top, is counted but set apart: accrued interest that is not paid out yet
   * (D-0030). That part is drawn in a lighter step of the same colour. At least a few pixels, so a small part still shows.
   */
  cap?: number
  /**
   * The month's figures can still change: it is in progress, or it is not closed while others on screen are
   * (`useMonthMarks`, D-0037). Its column is faint with a dashed outline, and the chart's key says why.
   */
  provisional?: boolean
  rows?: (readonly [label: string, value: string, swatch?: string])[]
}

const props = withDefaults(defineProps<{
  months: ColumnMonth[]
  series: SeriesKey[]
  /** Guide spacing. The ceiling is the next multiple above the tallest column. */
  tick?: number
  /** Explicit guides, overriding `tick`. */
  guides?: number[]
  label: string
  cursor?: 'band' | 'line'
  /** The word for a month's detail. Left out, it is what `monthMarks` says of the months given. */
  status?: (month: ColumnMonth) => string
}>(), { tick: 0, guides: undefined, cursor: 'band', status: undefined })

const total = (month: ColumnMonth) => month.values.reduce((sum, value) => sum + value, 0)
const own = computed(() => monthMarks(props.months, total))
const statusOf = (month: ColumnMonth) => props.status ? props.status(month) : own.value.status(month)
const marks = computed(() => {
  if (props.guides) return props.guides
  const step = props.tick || 1
  const ceiling = Math.max(step, Math.ceil(Math.max(0, ...props.months.map(total)) / step) * step)
  return Array.from({ length: Math.round(ceiling / step) + 1 }, (_, index) => index * step)
})
const tips = computed<MonthMark[]>(() => props.months.map(month => ({
  year: month.year, month: month.month, status: statusOf(month), value: money(total(month)),
  rows: [
    // Read like the column: top segment first, each with its colour; series that hold nothing that month are left out.
    ...(props.series.length > 1 ? props.series.map((key, index) => [key.label, money(month.values[index] ?? 0), (key.hollow ? 'hollow:' : '') + key.color] as const)
      .filter((_, index) => (month.values[index] ?? 0) !== 0).reverse() : []),
    ...(month.rows ?? []),
  ],
})))

/** Pixels the set-apart top of a column takes at least, the pixel of air under it included. */
const MIN_CAP = 4

function bars(month: ColumnMonth, x: number, y: (value: number) => number, slot: number) {
  const width = Math.min(24, slot * .73), left = x - width / 2
  const sum = total(month), cap = Math.min(Math.max(0, month.cap ?? 0), sum)
  // Above this line the column is the set-apart part. No cap: the line is the top of the column.
  const line = cap > 0 ? Math.min(y(0), Math.max(y(sum - cap), y(sum) + MIN_CAP)) : y(sum)
  let running = 0
  // The topmost segment that holds something carries the column's rounded corners.
  const top = month.values.findLastIndex(value => value > 0)
  return month.values.flatMap((value, index) => {
    const from = y(running)
    running += value
    if (value <= 0) return []
    const to = y(running), last = index === top
    const key = props.series[index]
    const fill = key?.color ?? 'var(--muted)'
    // An outlined segment (a provisional month, a remainder) is drawn half a pixel inside its box, so the line is
    // crisp. A sliver keeps its size: it is a few pixels so that it can be seen at all.
    const outlined = Boolean(month.provisional || key?.hollow)
    const shape = (box: { key: string; y: number; height: number; rounded: boolean; cap: boolean }) => {
      const inset = outlined && box.height > MIN_CAP ? .5 : 0
      return {
        ...box, fill, left: left + inset, width: width - 2 * inset, y: box.y + inset, height: Math.max(0, box.height - 2 * inset),
        class: { 'column-cap': box.cap, 'column-provisional': month.provisional, 'column-hollow': key?.hollow },
        stroke: outlined && box.height > 2 ? fill : undefined,
      }
    }
    // One pixel of air between stacked segments, and between a segment and its set-apart top.
    const edge = last ? to : to + 1
    const solid = shape({ key: index + 's', rounded: last && line <= edge, cap: false, y: Math.max(edge, line), height: Math.max(0, from - Math.max(edge, line)) })
    if (line <= edge) return [solid]
    const split = Math.min(from, line)
    const held = shape({ key: index + 'c', rounded: last, cap: true, y: edge, height: Math.max(0, split - edge - (split < from ? 1 : 0)) })
    return split < from ? [solid, held] : [held]
  })
}
</script>

<template>
  <MonthPlot :months="tips" :guides="marks" :label="label" :cursor="cursor">
    <template #default="{ layout }">
      <g v-for="(month, position) in months" :key="monthKey(month)" :data-provisional="month.provisional ? '' : undefined">
        <template v-for="bar in bars(month, layout.x(position), layout.y, layout.slot)" :key="bar.key">
          <path v-if="bar.rounded" :d="topBar(bar.left, bar.y, bar.width, bar.height)" :fill="bar.fill" :stroke="bar.stroke" :data-month="monthKey(month)"
            :class="bar.class" :style="bar.cap ? { '--cap-of': bar.fill } : undefined" />
          <rect v-else :x="bar.left" :y="bar.y" :width="bar.width" :height="bar.height" :fill="bar.fill" :stroke="bar.stroke" :class="bar.class"
            :style="bar.cap ? { '--cap-of': bar.fill } : undefined" />
        </template>
      </g>
    </template>
  </MonthPlot>
</template>
