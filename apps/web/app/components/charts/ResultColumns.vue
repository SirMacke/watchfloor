<script setup lang="ts">
/**
 * Profit and loss per period: revenue above the baseline, costs below, a tick at the net result.
 * A period can be selected (pointer, tap or arrow keys) for its three figures.
 */
const props = withDefaults(defineProps<{
  periods: { label: string; revenue: number; costs: number; result: number }[]
  color?: string
  /** Currency of the figures, when it is not the instance's base currency. */
  currency?: string
  label: string
}>(), { color: 'var(--company)' })

const { host, width, height, ready, viewBox, selected, anchor, hit, listeners } = usePlot({
  count: () => props.periods.length,
  center: index => chart.value.bars[index]?.x ?? 0,
})
const summary = computed(() => props.label + ', ' + props.periods.map(period => period.label + ' ' + money(period.result, props.currency)).join(', ')
  + '. Left and right arrows explore the periods.')

const chart = computed(() => {
  const left = 39, right = width.value - 2, top = 10, bottom = height.value - 23
  const step = 30000
  const up = Math.max(step, Math.ceil(Math.max(...props.periods.map(period => period.revenue), 0) * 1.02 / 10000) * 10000)
  const down = Math.max(step, Math.ceil(Math.max(...props.periods.map(period => period.costs), 0) * 1.02 / 10000) * 10000)
  const y = (value: number) => top + (up - value) * (bottom - top) / (up + down)
  const slot = (right - left) / Math.max(1, props.periods.length), barWidth = Math.min(24, slot * .66)
  const guides = []
  for (let guide = -Math.floor(down / step) * step; guide <= up; guide += step) {
    guides.push({ guide, y: crisp(y(guide)), label: guide ? fmt(guide / 1000) + 'K' : '0' })
  }
  return {
    left, right, guides, slot,
    bars: props.periods.map((period, index) => {
      const x = left + (index + .5) * slot, barLeft = x - barWidth / 2
      return {
        ...period, x, barLeft, barWidth, show: width.value > 475 || index % 2 === 0,
        revenuePath: topBar(barLeft, y(period.revenue), barWidth, Math.max(0, y(0) - y(period.revenue) - 1)),
        costY: y(0) + 1, costHeight: Math.max(0, y(-period.costs) - y(0) - 1), resultY: y(period.result),
      }
    }),
  }
})
const tip = computed(() => {
  const period = selected.value === null ? undefined : props.periods[selected.value]
  return period ? {
    title: period.label, value: money(period.result, props.currency),
    rows: [['Revenue', money(period.revenue, props.currency), props.color] as const, ['Costs', money(-period.costs, props.currency), '#767676'] as const],
  } : null
})
</script>

<template>
  <div ref="host" class="plot" role="group" tabindex="0" :aria-label="summary" v-on="listeners">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <rect class="cursor" :x="selected === null ? 0 : chart.bars[selected]!.x - chart.slot / 2" y="4" :width="chart.slot"
          :height="Math.max(0, height - 27)" :visibility="selected === null ? 'hidden' : 'visible'" />
        <template v-for="guide in chart.guides" :key="guide.guide">
          <line :x1="chart.left" :y1="guide.y" :x2="chart.right" :y2="guide.y" :class="guide.guide ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="chart.left - 5" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <g v-for="(bar, index) in chart.bars" :key="bar.label">
          <path :d="bar.revenuePath" :fill="color" />
          <rect :x="bar.barLeft" :y="bar.costY" :width="bar.barWidth" :height="bar.costHeight" fill="#767676" />
          <line class="result-line" :x1="bar.barLeft - 2" :y1="bar.resultY" :x2="bar.barLeft + bar.barWidth + 2" :y2="bar.resultY" stroke-width="1" />
          <text v-if="bar.show" class="axis-label" :x="bar.x" :y="height - 5" text-anchor="middle">{{ bar.label }}</text>
          <rect class="hit" :x="bar.x - chart.slot / 2" y="0" :width="chart.slot" :height="height" v-on="hit(index)" />
        </g>
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" status="Result" :value="tip?.value">
      <TipRows v-if="tip" :rows="tip.rows" />
    </ChartTooltip>
  </div>
</template>
