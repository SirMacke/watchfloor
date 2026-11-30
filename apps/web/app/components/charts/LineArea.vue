<script setup lang="ts">
import type { MonthState } from '#shared/types/dashboard'
import type { MonthMark } from './MonthPlot.vue'

/**
 * Monthly value as a line over a soft area, with an optional stepped reference
 * line (e.g. cost) and dots on months that carry events.
 */
export interface LineMonth {
  year: number
  month: number
  state?: MonthState
  value: number
  reference?: number
  marked?: boolean
  rows?: (readonly [string, string])[]
}

const props = withDefaults(defineProps<{
  months: LineMonth[]
  guides: number[]
  label: string
  /** CSS colour of the value line. */
  color?: string
}>(), { color: 'var(--ink)' })

// The words of the column charts (`monthMarks`): "Not closed" only next to closed months.
const marks = computed(() => monthMarks(props.months, month => month.value))
const tips = computed<MonthMark[]>(() => props.months.map(month => ({
  year: month.year, month: month.month, value: money(month.value), rows: month.rows, status: marks.value.status(month),
})))

function shapes(x: (index: number) => number, y: (value: number) => number, bottom: number) {
  const months = props.months
  if (!months.length) return null
  const line = 'M ' + months.map((month, index) => x(index) + ' ' + y(month.value)).join(' L ')
  const reference = months[0]!.reference === undefined ? '' : ['M', x(0), y(months[0]!.reference),
    ...months.slice(1).map((month, index) => 'H ' + x(index + 1) + ' V ' + y(month.reference ?? 0))].join(' ')
  return {
    line, reference, area: line + ' V ' + bottom + ' H ' + x(0) + ' Z',
    dots: months.flatMap((month, index) => month.marked || index === months.length - 1
      ? [{ index, cx: x(index), cy: y(month.value) }] : []),
  }
}
</script>

<template>
  <MonthPlot :months="tips" :guides="guides" :label="label" cursor="line">
    <template #default="{ layout }">
      <template v-for="shape in [shapes(layout.x, layout.y, layout.bottom)]" :key="0">
        <g v-if="shape">
          <path :d="shape.area" :fill="color" opacity=".09" />
          <path v-if="shape.reference" :d="shape.reference" fill="none" stroke="var(--muted)" stroke-dasharray="5 4" stroke-width="1.5" />
          <path :d="shape.line" fill="none" :stroke="color" stroke-width="2" stroke-linejoin="round" />
          <circle v-for="dot in shape.dots" :key="dot.index" :cx="dot.cx" :cy="dot.cy" :r="layout.width < 400 ? 2.5 : 3.5"
            :fill="color" stroke="var(--panel-solid)" />
        </g>
      </template>
    </template>
  </MonthPlot>
</template>
