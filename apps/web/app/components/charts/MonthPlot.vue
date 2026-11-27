<script setup lang="ts">
/**
 * Month explorer: the frame every monthly account chart shares. Draws guides, month
 * labels, hit areas, the cursor and the tooltip; the marks come from the default slot,
 * which receives the layout (`x(index)`, `y(value)`, `slot`, `top`, `bottom`).
 */
export interface MonthMark {
  year: number
  month: number
  status?: string
  /** Formatted headline value for the tooltip. */
  value: string
  rows?: (readonly [string, string])[]
}

const props = withDefaults(defineProps<{
  months: MonthMark[]
  /** Horizontal guides from zero up to the plot's ceiling. */
  guides: number[]
  label: string
  cursor?: 'band' | 'line'
}>(), { cursor: 'band' })

const { host, width, height, ready, viewBox, selected, anchor, select, hit, listeners } = usePlot({
  count: () => props.months.length,
  center: index => layout.value.x(index),
})

const layout = computed(() => {
  const left = width.value < 400 ? 32 : 40, right = width.value - 4
  const top = 10, bottom = height.value - 24
  const ceiling = props.guides.at(-1) || 1
  const slot = (right - left) / Math.max(1, props.months.length)
  return {
    left, right, top, bottom, slot, width: width.value, height: height.value,
    x: (index: number) => left + (index + .5) * slot,
    y: (value: number) => bottom - value / ceiling * (bottom - top),
  }
})

const labels = computed(() => {
  const { x } = layout.value
  const oneYear = props.months.length <= 12
  let previous = -Infinity
  return props.months.flatMap((month, index) => {
    const show = oneYear ? width.value > 555 || index % 2 === 1 : month.month === 1
    const at = x(index)
    if (!show || at - previous < (oneYear ? 23 : 34)) return []
    previous = at
    return [{ x: at, label: oneYear ? monthShort(month) : String(month.year) }]
  })
})
const tip = computed(() => selected.value === null ? undefined : props.months[selected.value])
const cursorX = computed(() => selected.value === null ? 0 : layout.value.x(selected.value))
</script>

<template>
  <div ref="host" class="plot" role="group" tabindex="0" :aria-label="label" v-on="listeners"
    @focus="selected === null && select(months.length - 1)">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <rect v-if="cursor === 'band'" class="cursor" :x="cursorX - layout.slot / 2" :y="layout.top - 4" :width="layout.slot"
          :height="layout.bottom - layout.top + 4" :visibility="selected === null ? 'hidden' : 'visible'" />
        <template v-for="guide in guides" :key="guide">
          <line :x1="layout.left" :y1="crisp(layout.y(guide))" :x2="layout.right" :y2="crisp(layout.y(guide))"
            :class="guide ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="layout.left - 6" :y="crisp(layout.y(guide)) + 4" text-anchor="end">{{ compact(guide) }}</text>
        </template>
        <slot :layout="layout" />
        <line v-if="cursor === 'line'" class="account-cursor" :x1="cursorX" :y1="layout.top" :x2="cursorX" :y2="layout.bottom"
          stroke-width="1" :visibility="selected === null ? 'hidden' : 'visible'" />
        <text v-for="tick in labels" :key="tick.x" class="axis-label" :x="tick.x" :y="height - 6" text-anchor="middle">{{ tick.label }}</text>
        <rect v-for="(month, index) in months" :key="monthKey(month)" class="hit" :data-month="monthKey(month)"
          :x="layout.left + index * layout.slot" y="0" :width="layout.slot" :height="height" v-on="hit(index)" />
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip && monthName(tip, true)" :status="tip?.status" :value="tip?.value">
      <TipRows v-if="tip?.rows?.length" :rows="tip.rows" />
    </ChartTooltip>
  </div>
</template>
