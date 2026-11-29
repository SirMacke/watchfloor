<script setup lang="ts">
import type { AssetClassInfo } from '#shared/types/dashboard'
import type { ProjectionCase, ProjectionPath } from '~/utils/projection'

/**
 * Yearly projection: baseline assets as muted stacked columns, baseline and scenario
 * net worth as lines, the downside–upside range as a band and the FI target as a dotted line.
 */
const props = defineProps<{
  paths: Record<ProjectionCase, ProjectionPath>
  classes: AssetClassInfo[]
  /** Show values in opening-close prices. */
  real: boolean
  target: number
  /** Name of the alternative case; without one only the baseline is drawn. */
  caseLabel?: string
  label: string
}>()

const years = computed(() => props.paths.base.rows)
const { host, width, height, ready, viewBox, selected, anchor, hit, listeners } = usePlot({
  count: () => years.value.length,
  center: index => chart.value.centers[index] ?? 0,
  start: () => 0,
})
const worth = (row: { net: number; deflator: number }, amount = row.net) => props.real ? amount / row.deflator : amount

const chart = computed(() => {
  const left = width.value < 500 ? 35 : 48, right = width.value - 14, top = 24, bottom = height.value - 29
  const all = Object.values(props.paths).flatMap(path => path.rows.map(row => worth(row)))
  const highest = Math.max(1, ...all)
  const raw = highest / 4, power = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find(scale => scale * power >= raw) ?? 10) * power
  const upper = Math.ceil(highest / step) * step
  const lower = Math.min(0, Math.floor(Math.min(...all) / step) * step)
  const y = (amount: number) => bottom - (amount - lower) / (upper - lower) * (bottom - top)
  const dx = (right - left - 18) / Math.max(1, years.value.length - 1)
  const centers = years.value.map((_, index) => left + 9 + index * dx)
  const coords = (kind: ProjectionCase) => props.paths[kind].rows.map((row, index) => [centers[index]!, y(worth(row))] as const)
  const guides = []
  for (let mark = lower; mark <= upper + step / 2; mark += step) {
    guides.push({ mark, y: y(mark), label: mark ? mark / 1e6 + 'M' : '0' })
  }
  const barWidth = Math.min(16, dx * .38)
  const columns = years.value.map((row, index) => {
    let stack = 0
    return props.classes.map(({ key }) => {
      const from = stack
      stack += Math.max(0, worth(row, row.balances[key]))
      return { key, path: topBar(centers[index]! - barWidth / 2, y(stack), barWidth, y(from) - y(stack)), opacity: index ? .42 : .78 }
    })
  })
  const targets = years.value.map(row => props.target * (props.real ? 1 : row.deflator))
  const showTarget = targets.every(amount => amount < upper && amount > lower)
  const wide = width.value > 650
  return {
    left, right, dx, centers, guides, columns,
    band: points(coords('high').concat(coords('low').reverse())),
    edges: [points(coords('high')), points(coords('low'))],
    lines: ([['base', 'baseline-path'], ['part', 'case-path']] as const).filter(([kind]) => kind === 'base' || props.caseLabel).map(([kind, cls]) => {
      const path = coords(kind)
      return { cls, points: points(path), end: path.at(-1) }
    }),
    target: showTarget ? {
      points: points(targets.map((amount, index) => [centers[index]!, y(amount)] as const)),
      x: centers[0]!, y: y(targets[0]!) - 6, label: 'FI · ' + targets[0]! / 1e6 + 'M',
    } : null,
    labels: years.value.flatMap((row, index) =>
      (wide ? index === 0 || row.year % 2 === 0 : index === 0 || row.year % 5 === 0) ? [{ x: centers[index]!, label: String(row.year) }] : []),
  }
})

const tip = computed(() => {
  const index = selected.value
  const base = index === null ? undefined : years.value[index]
  if (index === null || !base) return null
  const at = (kind: ProjectionCase) => money(worth(props.paths[kind].rows[index] ?? base))
  return {
    title: monthName(base), status: props.real ? 'Real' : 'Nominal', value: money(worth(base)),
    rows: [...(props.caseLabel ? [[props.caseLabel, at('part')] as const] : []), ['Downside', at('low')] as const, ['Upside', at('high')] as const],
  }
})
</script>

<template>
  <div ref="host" class="plot plan-chart" tabindex="0" role="group" :aria-label="label" v-on="listeners">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <template v-for="guide in chart.guides" :key="guide.mark">
          <line :x1="chart.left" :y1="guide.y" :x2="chart.right" :y2="guide.y" :class="guide.mark ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="chart.left - 7" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <polygon class="range-fill" :points="chart.band" />
        <polyline v-for="edge in chart.edges" :key="edge" class="scenario-edge" :points="edge" />
        <g v-for="(column, index) in chart.columns" :key="index">
          <path v-for="segment in column" :key="segment.key" :d="segment.path" :fill="`var(--${segment.key})`" :opacity="segment.opacity" />
        </g>
        <text v-for="tick in chart.labels" :key="tick.label" class="axis-label" :x="tick.x" :y="height - 5" text-anchor="middle">{{ tick.label }}</text>
        <template v-if="chart.target">
          <polyline :points="chart.target.points" fill="none" stroke="#8e8e8e" stroke-dasharray="2 5" />
          <text class="axis-label" :x="chart.target.x" :y="chart.target.y" text-anchor="start">{{ chart.target.label }}</text>
        </template>
        <template v-for="line in chart.lines" :key="line.cls">
          <polyline :class="line.cls" :points="line.points" />
          <circle v-if="line.end" :class="[line.cls, 'endpoint']" :cx="line.end[0]" :cy="line.end[1]" r="3.2" />
        </template>
        <rect v-for="(center, index) in chart.centers" :key="index" class="hit" :x="Math.max(chart.left, center - chart.dx / 2)" y="0"
          :width="index === chart.centers.length - 1 ? chart.dx / 2 + 8 : chart.dx" :height="height" v-on="hit(index)" />
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" :status="tip?.status" :value="tip?.value">
      <TipRows v-if="tip" :rows="tip.rows" />
    </ChartTooltip>
  </div>
</template>
