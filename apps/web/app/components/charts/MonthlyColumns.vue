<script setup lang="ts">
import type { MonthState, SeriesKey } from '#shared/types/dashboard'
import type { MonthMark } from './MonthPlot.vue'

/**
 * Monthly column plot in single-series or stacked mode, with month selection.
 * Used for broker value, coin split, P2P interest and bank pockets.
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
  /** Draw the open month translucent with an outline. */
  outlineOpen?: boolean
  status?: (month: ColumnMonth) => string
}>(), {
  tick: 0, guides: undefined, cursor: 'band',
  status: (month: ColumnMonth) => month.state === 'open' ? 'Open' : month.state === 'backfill' ? 'Backfill' : 'Closed',
})

const total = (month: ColumnMonth) => month.values.reduce((sum, value) => sum + value, 0)
const marks = computed(() => {
  if (props.guides) return props.guides
  const step = props.tick || 1
  const ceiling = Math.max(step, Math.ceil(Math.max(0, ...props.months.map(total)) / step) * step)
  return Array.from({ length: Math.round(ceiling / step) + 1 }, (_, index) => index * step)
})
const tips = computed<MonthMark[]>(() => props.months.map(month => ({
  year: month.year, month: month.month, status: props.status(month), value: money(total(month)),
  rows: [
    // Read like the column: top segment first, each with its colour; series that hold nothing that month are left out.
    ...(props.series.length > 1 ? props.series.map((key, index) => [key.label, money(month.values[index] ?? 0), key.color] as const)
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
  return month.values.flatMap((value, index) => {
    const from = y(running)
    running += value
    const to = y(running), last = index === month.values.length - 1
    const fill = props.series[index]?.color ?? 'var(--muted)'
    // One pixel of air between stacked segments, and between a segment and its set-apart top.
    const top = last ? to : to + 1
    const solid = { key: index + 's', left, width, fill, rounded: last && line <= top, cap: false, y: Math.max(top, line), height: Math.max(0, from - Math.max(top, line)) }
    if (line <= top) return [solid]
    const split = Math.min(from, line)
    const held = { key: index + 'c', left, width, fill, rounded: last, cap: true, y: top, height: Math.max(0, split - top - (split < from ? 1 : 0)) }
    return split < from ? [solid, held] : [held]
  })
}
</script>

<template>
  <MonthPlot :months="tips" :guides="marks" :label="label" :cursor="cursor">
    <template #default="{ layout }">
      <g v-for="(month, position) in months" :key="monthKey(month)">
        <template v-for="bar in bars(month, layout.x(position), layout.y, layout.slot)" :key="bar.key">
          <path v-if="bar.rounded" :d="topBar(bar.left, bar.y, bar.width, bar.height)" :fill="bar.fill" :data-month="monthKey(month)"
            :class="{ 'column-cap': bar.cap }" :style="bar.cap ? { '--cap-of': bar.fill } : undefined"
            v-bind="outlineOpen && month.state === 'open' ? { 'fill-opacity': .35, 'stroke': bar.fill, 'stroke-width': 1 } : {}" />
          <rect v-else :x="bar.left" :y="bar.y" :width="bar.width" :height="bar.height" :fill="bar.fill" :class="{ 'column-cap': bar.cap }"
            :style="bar.cap ? { '--cap-of': bar.fill } : undefined" />
        </template>
      </g>
    </template>
  </MonthPlot>
</template>
