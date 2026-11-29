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

function bars(month: ColumnMonth, x: number, y: (value: number) => number, slot: number) {
  const width = Math.min(24, slot * .73), left = x - width / 2
  let running = 0
  return month.values.map((value, index) => {
    const from = y(running)
    running += value
    const to = y(running), last = index === month.values.length - 1
    return {
      index, left, width, last, fill: props.series[index]?.color ?? 'var(--muted)',
      // One pixel of air between stacked segments.
      y: last ? to : to + 1, height: Math.max(0, from - to - (last ? 0 : 1)),
    }
  })
}
</script>

<template>
  <MonthPlot :months="tips" :guides="marks" :label="label" :cursor="cursor">
    <template #default="{ layout }">
      <g v-for="(month, position) in months" :key="monthKey(month)">
        <template v-for="bar in bars(month, layout.x(position), layout.y, layout.slot)" :key="bar.index">
          <path v-if="bar.last" :d="topBar(bar.left, bar.y, bar.width, bar.height)" :fill="bar.fill" :data-month="monthKey(month)"
            v-bind="outlineOpen && month.state === 'open' ? { 'fill-opacity': .35, 'stroke': bar.fill, 'stroke-width': 1 } : {}" />
          <rect v-else :x="bar.left" :y="bar.y" :width="bar.width" :height="bar.height" :fill="bar.fill" />
        </template>
      </g>
    </template>
  </MonthPlot>
</template>
