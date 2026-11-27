<script setup lang="ts">
/** Waterfall from an opening total through signed steps to a closing total. */
const props = withDefaults(defineProps<{
  steps: { label: string; value: number; total?: boolean }[]
  /** Colour of the total columns. */
  color?: string
  label: string
}>(), { color: 'var(--company)' })

const { host, width, height, ready, viewBox } = usePlot({ count: () => 0, center: () => 0 })

const summary = computed(() => props.label + ', ' + props.steps.map(step => step.label + ' ' + money(step.value)).join(', '))
const valueLabel = (value: number) => width.value < 470 && value !== 0
  ? (value / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + 'K'
  : fmt(value)

const bars = computed(() => {
  const bottom = height.value - 23, top = 22
  let running = 0, peak = 0
  for (const step of props.steps) {
    running = step.total ? step.value : running + step.value
    peak = Math.max(peak, running)
  }
  const y = (value: number) => bottom - value / (peak || 1) * (bottom - top)
  const slot = width.value / Math.max(1, props.steps.length), barWidth = Math.min(24, slot * .46)
  running = 0
  return {
    bottom: bottom + .5,
    items: props.steps.map((step, index) => {
      const start = step.total ? 0 : running, end = start + step.value
      const x = slot * (index + .5), highest = y(Math.max(start, end)), left = x - barWidth / 2
      const link = index ? { x1: left - slot + barWidth, x2: left, y: y(running) } : null
      running = end
      return {
        ...step, x, left, highest, link,
        path: topBar(left, highest - (step.value ? 0 : 1), barWidth, Math.max(2, Math.abs(y(start) - y(end)))),
        fill: step.total ? props.color : step.value < 0 ? '#777777' : '#b5b5b5',
        text: (!step.total && step.value > 0 ? '+' : '') + valueLabel(step.value),
      }
    }),
  }
})
</script>

<template>
  <div ref="host" class="plot">
    <svg role="img" :aria-label="summary" :viewBox="viewBox">
      <template v-if="ready">
        <line class="zero-line" x1="0" :y1="bars.bottom" :x2="width" :y2="bars.bottom" stroke-width="1" />
        <g v-for="bar in bars.items" :key="bar.label">
          <line v-if="bar.link" class="zero-line" :x1="bar.link.x1" :y1="bar.link.y" :x2="bar.link.x2" :y2="bar.link.y" stroke-width="1" />
          <path :d="bar.path" :fill="bar.fill"><title>{{ bar.label }} · {{ money(bar.value) }}</title></path>
          <text class="axis-label plot-name" :x="bar.x" :y="bar.highest - 6" text-anchor="middle">{{ bar.text }}</text>
          <text class="axis-label" :x="bar.x" :y="height - 5" text-anchor="middle">{{ bar.label }}</text>
        </g>
      </template>
    </svg>
  </div>
</template>
