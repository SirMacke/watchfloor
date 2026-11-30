<script setup lang="ts">
/**
 * Income and spending side by side per month. A tagged purchase is hatched inside
 * the spending column. A month without a complete spending feed shows "?" instead
 * of a short column. A month that is not closed yet is drawn as a dashed outline
 * when closed months are on screen too (`monthMarks`, D-0038): where none is closed,
 * every month is equally provisional and none is drawn apart. A month whose spending
 * is partial (D-0027) keeps its column, outlined in the colour of incomplete coverage,
 * and names the accounts without a complete statement in the tooltip.
 */
export interface FlowBar {
  year: number
  month: number
  income: number
  spending: number | null
  rows: (readonly [string, string])[]
  /** Tagged spending already included in `spending`. */
  tagged: number
  /** True for a month drawn apart: not closed, next to closed ones (`monthMarks`). */
  open?: boolean
  /** The word for the month's detail: "Closed", "Not closed", or none where nothing on screen is closed. */
  status?: string
  /** Set when `spending` is a partial figure: how many cash accounts have a complete statement, and the others by name. */
  partial?: { covered: number; accounts: number; missing: string[] }
}

/** Accounts named in the tooltip before the rest are counted. */
const NAMED = 3

const props = withDefaults(defineProps<{ months: FlowBar[]; tick?: number; label: string }>(), { tick: 15000 })

const { host, width, height, ready, viewBox, selected, anchor, hit, listeners } = usePlot({
  count: () => props.months.length,
  center: index => chart.value.bars[index]?.cx ?? 0,
})

const chart = computed(() => {
  const left = width.value < 500 ? 34 : 43, right = width.value - 6, bottom = height.value - 24, top = 13
  const slot = (right - left) / Math.max(1, props.months.length)
  const bar = Math.min(24, slot * .32), gap = Math.min(5, slot * .10)
  const peak = Math.max(0, ...props.months.flatMap(month => [month.income, month.spending ?? 0]))
  const ceiling = Math.max(4 * props.tick, Math.ceil(peak / props.tick) * props.tick)
  const y = (value: number) => bottom - value / ceiling * (bottom - top)
  const guides = []
  for (let mark = 0; mark <= ceiling; mark += props.tick) guides.push({ mark, y: y(mark), label: compact(mark) })
  return {
    left, right, bottom, slot, bar, guides,
    bars: props.months.map((month, index) => {
      const cx = left + (index + .5) * slot, spendX = cx + gap / 2
      const spendY = month.spending === null ? bottom : y(month.spending)
      return {
        key: monthKey(month), cx, spendX, label: monthShort(month), showLabel: width.value > 490 || index % 2 === 0,
        open: Boolean(month.open), partial: Boolean(month.partial),
        income: topBar(cx - gap / 2 - bar, y(month.income), bar, bottom - y(month.income)),
        spending: month.spending === null ? null : topBar(spendX, spendY, bar, bottom - spendY),
        tagged: month.spending !== null && month.tagged ? { y: spendY, height: y(0) - y(month.tagged), cost: month.tagged } : null,
      }
    }),
  }
})

const tip = computed(() => {
  const month = selected.value === null ? undefined : props.months[selected.value]
  if (!month) return null
  const known = month.spending !== null, partial = month.partial
  // The savings rate of a single month is shown only when its spending is complete.
  const saved = known && !partial && month.income > 0 ? percent((month.income - month.spending!) / month.income, 1) + ' saved' : '—'
  const status = !known ? 'Incomplete' : partial ? `Partial · ${partial.covered} of ${partial.accounts} accounts` : month.status ?? ''
  const missing = partial?.missing.length
    ? partial.missing.slice(0, NAMED).join(', ') + (partial.missing.length > NAMED ? ` +${partial.missing.length - NAMED} more` : '')
    : null
  return { title: monthName(month, true), status, value: saved, rows: month.rows, missing }
})
</script>

<template>
  <div ref="host" class="plot flow-chart" tabindex="0" role="group" :aria-label="label" v-on="listeners">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <defs>
          <pattern id="flow-hatch" patternUnits="userSpaceOnUse" width="5" height="5">
            <path d="M-1 1L1 -1M0 5L5 0M4 6L6 4" stroke="#ddd" stroke-width="1.2" />
          </pattern>
        </defs>
        <template v-for="guide in chart.guides" :key="guide.mark">
          <line :x1="chart.left" :y1="guide.y" :x2="chart.right" :y2="guide.y" :class="guide.mark ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="chart.left - 8" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <g v-for="(bar, index) in chart.bars" :key="bar.key">
          <path class="income-bar" :class="{ provisional: bar.open }" :d="bar.income" />
          <path v-if="bar.spending" class="spend-bar" :class="{ provisional: bar.open, partial: bar.partial }" :d="bar.spending" />
          <text v-else class="axis-label" :x="bar.spendX + chart.bar / 2" :y="chart.bottom - 8" text-anchor="middle">?</text>
          <rect v-if="bar.tagged" :x="bar.spendX" :y="bar.tagged.y" :width="chart.bar" :height="bar.tagged.height"
            fill="url(#flow-hatch)" :data-tagged-cost="bar.tagged.cost" />
          <text v-if="bar.showLabel" class="axis-label" :x="bar.cx" :y="height - 4" text-anchor="middle">{{ bar.label }}</text>
          <rect class="hit" :x="bar.cx - chart.slot / 2" y="0" :width="chart.slot" :height="chart.bottom + 1" v-on="hit(index)" />
        </g>
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" :status="tip?.status" :value="tip?.value">
      <TipRows v-if="tip" :rows="tip.rows" />
      <p v-if="tip?.missing" class="tooltip-note">No complete statement: {{ tip.missing }}</p>
    </ChartTooltip>
  </div>
</template>
