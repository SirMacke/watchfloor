<script setup lang="ts">
/** Profit and loss per period: revenue above the baseline, costs below, a tick at the net result. */
const props = withDefaults(defineProps<{
  periods: { label: string; revenue: number; costs: number; result: number }[]
  color?: string
  label: string
}>(), { color: 'var(--company)' })

const { host, width, height, ready, viewBox } = usePlot({ count: () => 0, center: () => 0 })
const summary = computed(() => props.label + ', ' + props.periods.map(period => period.label + ' ' + money(period.result)).join(', '))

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
    left, right, guides,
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
</script>

<template>
  <div ref="host" class="plot">
    <svg role="img" :aria-label="summary" :viewBox="viewBox">
      <template v-if="ready">
        <template v-for="guide in chart.guides" :key="guide.guide">
          <line :x1="chart.left" :y1="guide.y" :x2="chart.right" :y2="guide.y" :class="guide.guide ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="chart.left - 5" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <g v-for="bar in chart.bars" :key="bar.label">
          <title>{{ bar.label }} · Revenue {{ money(bar.revenue) }} · Costs {{ money(bar.costs) }} · Result {{ money(bar.result) }}</title>
          <path :d="bar.revenuePath" :fill="color" />
          <rect :x="bar.barLeft" :y="bar.costY" :width="bar.barWidth" :height="bar.costHeight" fill="#767676" />
          <line class="result-line" :x1="bar.barLeft - 2" :y1="bar.resultY" :x2="bar.barLeft + bar.barWidth + 2" :y2="bar.resultY" stroke-width="1" />
          <text v-if="bar.show" class="axis-label" :x="bar.x" :y="height - 5" text-anchor="middle">{{ bar.label }}</text>
        </g>
      </template>
    </svg>
  </div>
</template>
