<script setup lang="ts">
import type { AssetClass, AssetClassInfo, Milestone, MonthState, SpendingTag, WealthMonth } from '#shared/types/dashboard'

/**
 * Monthly net worth as columns stacked by asset class, with the projection after a
 * "Today" line, the scenario range, milestone flags, spending-tag caps and a
 * month-state track under the baseline. Debt is deducted at the base so the
 * silhouette is net worth.
 */
const props = withDefaults(defineProps<{
  history: WealthMonth[]
  forecast: WealthMonth[]
  /** Net worth per forecast month in the upside and downside scenarios. */
  upside: number[]
  downside: number[]
  classes: AssetClassInfo[]
  milestones: Milestone[]
  tag?: SpendingTag | null
  stateTrack?: boolean
  label: string
}>(), { tag: null, stateTrack: true })

interface Column {
  key: string
  year: number
  month: number
  state: MonthState
  net: number
  debt: number
  assets: Record<AssetClass, number>
  gap?: WealthMonth['gap']
  projected: boolean
  /** Months after the last actual month. */
  step: number
}
const STATUS: Record<MonthState, string> = {
  open: 'Open', closed: 'Closed', backfill: 'Backfilled', unknown: 'Partial', incomplete: 'Incomplete', plan: 'Forecast',
}
const toColumn = (d: WealthMonth, projected: boolean, step: number): Column => ({
  key: monthKey(d), year: d.year, month: d.month, state: d.state, net: Number(d.net), debt: Number(d.debt),
  assets: Object.fromEntries(Object.entries(d.assets).map(([key, value]) => [key, Number(value)])) as Column['assets'],
  gap: d.gap, projected, step,
})
const series = computed(() => [
  ...props.history.map(d => toColumn(d, false, 0)),
  ...props.forecast.map((d, index) => toColumn(d, true, index + 1)),
])
const past = computed(() => props.history.length)
const current = computed(() => series.value[past.value - 1])
const yearly = computed(() => past.value > 12)

const tagEntries = computed(() => (props.tag?.entries ?? []).map(entry => ({ ...entry, cost: Number(entry.amount) })))
const tagStart = computed(() => tagEntries.value[0]?.month)
const tagTotal = computed(() => tagEntries.value.reduce((sum, entry) => sum + entry.cost, 0))
const costTo = (month: string) => tagEntries.value.reduce((sum, entry) => month >= entry.month ? sum + entry.cost : sum, 0)
const flags = computed(() => new Map(props.milestones.map(event => [event.month, event])))

const { host, width, height, ready, viewBox, selected, anchor, select, hit, listeners } = usePlot({
  count: () => series.value.length,
  center: index => layout.value.x(index),
  start: () => past.value - 1,
})
const onFlag = ref(false)
const hatch = 'tag-hatch'

const layout = computed(() => {
  const compactPlot = width.value < 520
  const left = compactPlot ? 25 : 38, right = width.value - 5
  const top = compactPlot ? 24 : 32, bottom = height.value - 23
  const count = Math.max(1, series.value.length)
  const maxValue = Math.max(
    1,
    ...series.value.map(d => d.net + costTo(d.key)),
    ...props.upside.slice(0, props.forecast.length),
  )
  const ceiling = Math.ceil(maxValue / 500000) * 500000
  const y = (value: number) => bottom - value * (bottom - top) / ceiling
  const slot = (right - left) / count
  const barWidth = Math.min(24, slot * (compactPlot ? .78 : .75))
  const x = (index: number) => left + (index + .5) * slot
  const todayX = Math.round(left + past.value * slot) + .5
  return { compactPlot, left, right, top, bottom, ceiling, y, slot, barWidth, x, todayX }
})

const guides = computed(() => {
  const { ceiling, y, left, right } = layout.value
  const marks = []
  for (let mark = 0; mark <= ceiling; mark += 2e6) {
    marks.push({ mark, y: crisp(y(mark)), left, right, label: mark ? mark / 1e6 + 'M' : '0' })
  }
  return marks
})

const columns = computed(() => {
  const { x, y, barWidth } = layout.value
  return series.value.map((d, index) => {
    const left = x(index) - barWidth / 2
    const tagCost = costTo(d.key)
    // Deduct debt from the first classes so the column height equals net worth.
    let debt = d.debt
    const parts = props.classes.map(({ key }) => {
      const offset = Math.min(debt, d.assets[key])
      debt -= offset
      return [key, d.assets[key] - offset] as const
    }).filter(([, value]) => value > 0)
    const available = y(0) - y(d.net) - 2 * (parts.length - 1 + Number(tagCost > 0))
    let bottom = y(0)
    const segments = parts.map(([key, value], position) => {
      const segmentHeight = Math.max(0, available * value / d.net)
      const top = bottom - segmentHeight
      bottom = top - 2
      return {
        key, x: left, y: top, height: segmentHeight, rounded: position === parts.length - 1,
        fill: d.projected ? `color-mix(in srgb, var(--${key}) 54%, #171717)` : `var(--${key})`,
      }
    })
    const cap = tagCost > 0 ? { path: topBar(left + .5, y(d.net + tagCost), barWidth - 1, y(d.net) - y(d.net + tagCost)), cost: tagCost } : null
    const gapY = d.gap ? y(d.net) + (tagCost ? 2 : 0) - 3 : null
    return { d, left, segments, cap, gapY }
  })
})

const scenario = computed(() => {
  const { x, y, todayX } = layout.value
  const start = [todayX, y(current.value?.net ?? 0)] as const
  const edge = (cases: number[]) => [start, ...props.forecast.map((_, index) => [x(past.value + index), y(cases[index] ?? 0)] as const)]
  const hi = edge(props.upside), lo = edge(props.downside)
  return { band: points(hi.concat(lo.slice().reverse())), edges: [points(hi), points(lo)] }
})

const markers = computed(() => {
  const { x, y } = layout.value
  return series.value.flatMap((d, index) => {
    const starts = d.key === tagStart.value
    const milestone = flags.value.get(d.key)
    if (!starts && !milestone) return []
    const cx = x(index), top = y(d.net + costTo(d.key)) - 10
    const reach = starts ? 12 : 8, notch = starts ? 9 : 6
    const name = starts && width.value >= 600 ? props.tag!.label : ''
    const textWidth = name.length * 7.4 + 9
    return [{
      index, x: cx, y: top, starts,
      path: ['M', cx, top + 2, 'V', top - 9, 'H', cx + reach, 'L', cx + notch, top - 5, 'L', cx + reach, top - 1, 'H', cx, 'Z'].join(' '),
      fill: milestone?.planned && !starts ? '#151515' : starts ? '#f3f3f3' : '#acacac',
      stroke: starts ? '#f3f3f3' : '#acacac',
      name, textWidth, labelLeft: Math.min(width.value - textWidth - 2, Math.max(0, cx - textWidth / 2)),
    }]
  })
})

const axis = computed(() => {
  const { x, left, right, compactPlot } = layout.value
  let previous = -Infinity
  return series.value.flatMap((d, index) => {
    const january = d.month === 1
    const eligible = yearly.value ? january : index === 0 || (d.month - 1) % 3 === 0
    if (!eligible) return []
    const position = Math.min(right - 13, Math.max(left + 10, x(index)))
    if (position - previous < (compactPlot ? 36 : 51)) return []
    previous = position
    const label = yearly.value ? String(d.year) : monthShort(d) + (index === 0 || january ? ' ’' + String(d.year).slice(2) : '')
    return [{ x: position, label }]
  })
})

const track = computed(() => {
  const { x, barWidth, bottom } = layout.value
  // Months without evidence leave a gap in the track.
  return series.value.flatMap((d, index) => d.projected || d.state === 'unknown' ? [] : [{
    key: d.key, state: d.state, x: x(index) - barWidth / 2, y: bottom + 3, width: barWidth,
  }])
})

const tip = computed(() => {
  const index = selected.value
  const d = index === null ? undefined : series.value[index]
  if (!d) return null
  const tag = props.tag
  const tagRows: (readonly [string, string])[] = []
  if (tag && tagStart.value && d.key >= tagStart.value) {
    const cost = costTo(d.key)
    tagRows.push(['Cost to date', money(cost)], ['Without spend', money(d.net + cost)], ['Tag total', money(tagTotal.value)])
    const purchase = tagEntries.value.find(entry => entry.month === d.key)
    if (purchase) tagRows.push([purchase.label, money(purchase.cost)])
    if (d.key === tagStart.value && current.value && tagEntries.value.at(-1)!.month > current.value.key) {
      tagRows.push(['Includes planned', money(tagTotal.value - costTo(current.value.key))])
    }
  }
  const values: (readonly [string, string])[] = onFlag.value ? [] : [
    ...props.classes.map(asset => [asset.label,
      d.gap?.asset === asset.key && !d.assets[asset.key] ? 'Unknown' : fmt(d.assets[asset.key])] as const),
    ['Liabilities', fmt(-d.debt)],
  ]
  const range: (readonly [string, string])[] = d.projected
    ? [['Downside', money(props.downside[d.step - 1] ?? 0)], ['Upside', money(props.upside[d.step - 1] ?? 0)]]
    : []
  const event = flags.value.get(d.key)
  const note = event && event.label !== tag?.label && !(tag && event.tagId === tag.id) && d.key !== tagStart.value ? event.label : ''
  return {
    title: monthName(d, true), status: STATUS[d.state], value: money(d.net),
    tagName: tagRows.length ? tag!.label : '', tagRows, values, range, note,
    gap: d.gap ? d.gap.source + ' · ' + d.gap.reason : '',
  }
})

function inspect(index: number, flag: boolean) {
  const handlers = hit(index, flag)
  return {
    pointermove: (event: PointerEvent) => { onFlag.value = flag; handlers.pointermove(event) },
    click: (event: MouseEvent) => { onFlag.value = flag; handlers.click(event) },
  }
}
const tagFlag = computed(() => markers.value.find(marker => marker.starts))
</script>

<template>
  <div ref="host" class="plot wealth-plot" role="group" tabindex="0" :aria-label="label"
    v-on="listeners" @keydown="onFlag = false">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <defs>
          <pattern :id="hatch" patternUnits="userSpaceOnUse" width="5" height="5">
            <rect width="5" height="5" fill="#191919" />
            <path d="M-1 1L1 -1 M0 5L5 0 M4 6L6 4" stroke="#d5d5d5" stroke-width="1" />
          </pattern>
        </defs>
        <rect class="forecast-field" :x="layout.todayX" :y="layout.top - 8"
          :width="Math.max(0, layout.right - layout.todayX)" :height="layout.bottom - layout.top + 8" />
        <rect class="cursor" :width="layout.slot" :y="layout.top - 8" :height="layout.bottom - layout.top + 8"
          :x="selected === null ? 0 : layout.x(selected) - layout.slot / 2" :visibility="selected === null ? 'hidden' : 'visible'" />
        <template v-for="guide in guides" :key="guide.mark">
          <line :x1="guide.left" :y1="guide.y" :x2="guide.right" :y2="guide.y" :class="guide.mark ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="guide.left - 6" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <polygon v-if="forecast.length" class="scenario-band" :points="scenario.band" />

        <g v-for="column in columns" :key="column.d.key">
          <template v-for="segment in column.segments" :key="segment.key">
            <path v-if="segment.rounded" class="class-segment" :d="topBar(segment.x, segment.y, layout.barWidth, segment.height)"
              :fill="segment.fill" :data-class="segment.key" :data-month="column.d.key" />
            <rect v-else class="class-segment" :x="segment.x" :y="segment.y" :width="layout.barWidth" :height="segment.height"
              :fill="segment.fill" :data-class="segment.key" :data-month="column.d.key" />
          </template>
          <rect v-if="column.gapY !== null" :x="column.left" :y="column.gapY" :width="layout.barWidth" height="3" :fill="`url(#${hatch})`" />
          <path v-if="column.cap" class="tag-cap" :d="column.cap.path" :data-month="column.d.key" :data-cost="column.cap.cost" />
        </g>

        <template v-if="forecast.length">
          <polyline v-for="edge in scenario.edges" :key="edge" class="scenario-edge" :points="edge" />
        </template>
        <line class="today-line" :x1="layout.todayX" :y1="layout.top - 8" :x2="layout.todayX" :y2="layout.bottom" stroke-width="1" />
        <text class="axis-label plot-name" :x="layout.todayX + 7" :y="layout.top - 13" text-anchor="start">Today</text>
        <text v-if="layout.right - layout.todayX > 105" class="axis-label" :x="layout.right" :y="layout.top - 13" text-anchor="end">Forecast</text>

        <g v-if="stateTrack" class="state-track">
          <rect v-for="mark in track" :key="mark.key" :class="'state-' + mark.state" :x="mark.x" :y="mark.y" :width="mark.width" height="2" rx="1" />
        </g>

        <g v-for="marker in markers" :key="marker.index">
          <line class="milestone-stem" :x1="marker.x" :y1="marker.y + 2" :x2="marker.x" :y2="marker.y + 10" stroke-width="1" />
          <path :d="marker.path" :fill="marker.fill" :stroke="marker.stroke" />
          <template v-if="marker.name">
            <rect class="flag-label-bg" :x="marker.labelLeft" :y="marker.y - 31" :width="marker.textWidth" height="17" rx="3" />
            <text class="axis-label plot-name" :x="marker.labelLeft + marker.textWidth / 2" :y="marker.y - 19" text-anchor="middle">{{ marker.name }}</text>
          </template>
        </g>

        <text v-for="tick in axis" :key="tick.label + tick.x" class="axis-label" :x="tick.x" :y="height - 5" text-anchor="middle">{{ tick.label }}</text>

        <rect v-for="(column, index) in columns" :key="'hit-' + column.d.key" class="hit" :data-month="column.d.key"
          :x="layout.x(index) - layout.slot / 2" y="0" :width="layout.slot" :height="height" v-on="inspect(index, false)" />
        <rect v-if="tagFlag" class="hit tag-flag" :x="tagFlag.x - 4" :y="tagFlag.y - 11" width="19" height="22"
          v-on="inspect(tagFlag.index, true)" />
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" :status="tip?.status" :value="tip?.value">
      <template v-if="tip">
        <div v-if="tip.tagRows.length" class="tooltip-note">
          <strong>{{ tip.tagName }}</strong>
          <TipRows :rows="tip.tagRows" />
        </div>
        <div v-if="tip.values.length" class="tooltip-note"><TipRows :rows="tip.values" /></div>
        <div v-if="tip.range.length" class="tooltip-note"><TipRows :rows="tip.range" /></div>
        <p v-if="tip.note" class="tooltip-note">{{ tip.note }}</p>
        <p v-if="tip.gap" class="tooltip-note">{{ tip.gap }}</p>
      </template>
    </ChartTooltip>
  </div>
</template>
