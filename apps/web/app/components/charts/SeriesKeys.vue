<script setup lang="ts">
import type { SeriesKey } from '#shared/types/dashboard'

/**
 * The key of an account chart: one entry per series on screen and, last, what a faint dashed column means
 * (`state`, from `useMonthMarks`), only while such a column is there to see. Renders nothing when it has no
 * entry, so a chart of one series and closed months has no key at all.
 */
const props = withDefaults(defineProps<{
  /** Left out for a chart of a single series: its heading already names it. */
  series?: SeriesKey[]
  /** "Month in progress", "Not closed yet", or empty. */
  state?: string
  /** The colour of the dashed swatch: the chart's own when it has one series. */
  color?: string
  label: string
}>(), { series: () => [], state: '', color: undefined })
const any = computed(() => props.series.length > 0 || Boolean(props.state))
/** A chart of one series marks its months in that series' colour; a stack has no one colour to use. */
const swatch = computed(() => props.color ?? (props.series.length === 1 ? props.series[0]!.color : undefined))
</script>

<template>
  <div v-if="any" class="series-key" :aria-label="label">
    <span v-for="key in series" :key="key.label">
      <i class="swatch" aria-hidden="true" :class="{ 'swatch-hollow': key.hollow }" :style="{ '--swatch': key.color }" />{{ key.label }}
    </span>
    <span v-if="state" class="state-key" title="Figures for this month can still change">
      <i class="swatch swatch-provisional" aria-hidden="true" :style="swatch ? { '--swatch': swatch } : undefined" />{{ state }}
    </span>
  </div>
</template>
