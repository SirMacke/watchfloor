<script setup lang="ts">
/**
 * Waterfall from an opening total through signed steps to a closing total.
 * A step can be selected (pointer, tap or arrow keys) for its exact figure and the total it leads to.
 */
const props = withDefaults(defineProps<{
  steps: { label: string; value: number; total?: boolean }[]
  /** Colour of the total columns. */
  color?: string
  /** Currency of the steps, when it is not the instance's base currency. */
  currency?: string
  label: string
}>(), { color: 'var(--company)' })

const { host, width, height, ready, viewBox, selected, anchor, hit, listeners } = usePlot({
  count: () => props.steps.length,
  center: index => bars.value.items[index]?.x ?? 0,
})

const summary = computed(() => props.label + ', ' + props.steps.map(step => step.label + ' ' + money(step.value, props.currency)).join(', ')
  + '. Left and right arrows explore the steps.')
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
    bottom: bottom + .5, slot,
    items: props.steps.map((step, index) => {
      const start = step.total ? 0 : running, end = start + step.value
      const x = slot * (index + .5), highest = y(Math.max(start, end)), left = x - barWidth / 2
      const link = index ? { x1: left - slot + barWidth, x2: left, y: y(running) } : null
      running = end
      return {
        ...step, x, left, highest, link, after: end,
        path: topBar(left, highest - (step.value ? 0 : 1), barWidth, Math.max(2, Math.abs(y(start) - y(end)))),
        fill: step.total ? props.color : step.value < 0 ? '#777777' : '#b5b5b5',
        text: (!step.total && step.value > 0 ? '+' : '') + valueLabel(step.value),
      }
    }),
  }
})
const tip = computed(() => {
  const step = selected.value === null ? undefined : bars.value.items[selected.value]
  return step ? {
    title: step.label, status: step.total ? 'Total' : 'Change',
    value: (step.total || step.value <= 0 ? '' : '+') + money(step.value, props.currency),
    rows: step.total ? [] : [['Running total', money(step.after, props.currency)] as const],
  } : null
})
</script>

<template>
  <div ref="host" class="plot" role="group" tabindex="0" :aria-label="summary" v-on="listeners">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <rect class="cursor" :x="selected === null ? 0 : bars.items[selected]!.x - bars.slot / 2" y="4" :width="bars.slot"
          :height="Math.max(0, height - 27)" :visibility="selected === null ? 'hidden' : 'visible'" />
        <line class="zero-line" x1="0" :y1="bars.bottom" :x2="width" :y2="bars.bottom" stroke-width="1" />
        <g v-for="(bar, index) in bars.items" :key="bar.label">
          <line v-if="bar.link" class="zero-line" :x1="bar.link.x1" :y1="bar.link.y" :x2="bar.link.x2" :y2="bar.link.y" stroke-width="1" />
          <path :d="bar.path" :fill="bar.fill" />
          <text class="axis-label plot-name" :x="bar.x" :y="bar.highest - 6" text-anchor="middle">{{ bar.text }}</text>
          <text class="axis-label" :x="bar.x" :y="height - 5" text-anchor="middle">{{ bar.label }}</text>
          <rect class="hit" :x="bar.x - bars.slot / 2" y="0" :width="bars.slot" :height="height" v-on="hit(index)" />
        </g>
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" :status="tip?.status" :value="tip?.value">
      <TipRows v-if="tip?.rows.length" :rows="tip.rows" />
    </ChartTooltip>
  </div>
</template>
