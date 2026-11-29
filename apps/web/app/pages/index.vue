<script setup lang="ts">
import type { AssetClass, OverviewResponse } from '#shared/types/dashboard'
import type { EntryContext } from '#shared/types/write'

useHead({ title: 'Overview' })
const { data } = await useFetch<OverviewResponse>('/api/overview')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Overview unavailable', fatal: true })
const overview = computed(() => data.value!)

const route = useRoute()
const router = useRouter()
// History months shown → forecast months shown.
const PERIODS: Record<number, number> = { 12: 6, 36: 12, 60: 24 }
const RANGES = [{ value: 12, label: '1Y' }, { value: 36, label: '3Y' }, { value: 60, label: '5Y' }]
const ANCHORS: Record<AssetClass, string> = {
  cash: 'cash', broker: 'brokerage', company: 'companies', p2p: 'p2p', physical: 'physical', crypto: 'crypto',
}

const tagId = ref(overview.value.tags.some(tag => tag.id === route.query.tag) ? String(route.query.tag) : '')
const tag = computed(() => overview.value.tags.find(item => item.id === tagId.value) ?? null)
const requested = Number(route.query.range)
const range = ref(Object.hasOwn(PERIODS, requested) ? requested : 60)

/** Widen the range when the tag starts before the first visible month. */
function reveal() {
  const first = overview.value.history.at(-range.value)
  const start = tag.value?.entries[0]?.month
  if (first && start && start < monthKey(first) && range.value < 36) range.value = 36
}
if (!route.query.range) reveal()
onMounted(() => {
  if (!route.query.range && !tagId.value && innerWidth <= 620) range.value = 12
})
watch(tagId, reveal)
watch([tagId, range], () => {
  router.replace({ query: { ...(tagId.value ? { tag: tagId.value } : {}), range: range.value } })
})

const history = computed(() => overview.value.history.slice(-range.value))
const horizon = computed(() => PERIODS[range.value] ?? 24)
const forecast = computed(() => overview.value.forecast.slice(0, horizon.value))
const upside = computed(() => overview.value.upside.slice(0, horizon.value).map(Number))
const downside = computed(() => overview.value.downside.slice(0, horizon.value).map(Number))
const tagTotal = computed(() => tag.value?.entries.reduce((sum, entry) => sum + Number(entry.amount), 0) ?? 0)

const latest = computed(() => overview.value.history.at(-1)!)
const allocation = computed(() => {
  const total = overview.value.classes.reduce((sum, asset) => sum + Number(latest.value.assets[asset.key]), 0)
  return overview.value.classes.map((asset) => {
    const value = Number(latest.value.assets[asset.key]), share = total ? value / total : 0
    return { ...asset, share, to: '/accounts#' + ANCHORS[asset.key], title: asset.name + ' · ' + money(value),
      text: percent(share, share < .0995 ? 1 : 0) }
  })
})

const figures = computed(() => {
  const k = overview.value.kpis
  const liquid = Number(k.liquid), change = Number(k.monthChange), cash = Number(k.cash)
  return [
    { label: 'Liquid', value: shortAmount(liquid), unit: 'SEK', note: percent(k.liquidShare) + ' of assets', exact: money(liquid) },
    { label: k.monthLabel, value: shortAmount(change, true), unit: 'SEK',
      note: percent(k.monthChangeRate, 1, true) + ' MoM', exact: signed(change) + ' SEK' },
    // Runway needs spending history; without it there is nothing to divide by.
    k.runwayMonths > 0
      ? { label: 'Runway', value: k.runwayMonths.toFixed(1), unit: 'MO', note: shortAmount(cash) + ' SEK cash' }
      : { label: 'Runway', value: '—', note: shortAmount(cash) + ' SEK cash' },
    { label: 'Independence', value: Math.round(k.independence * 100) + '%',
      note: k.independenceYear ? k.independenceYear + ' projected' : '20+ years' },
  ]
})

// A new instance: no month holds a value yet. Invite the first step instead of drawing zeros.
const empty = computed(() => overview.value.history.every(month =>
  !Number(month.debt) && overview.value.classes.every(asset => !Number(month.assets[asset.key]))))
// The guide needs to know how far the owner has come; only an empty instance asks.
const { data: entry } = empty.value
  ? await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
  : { data: ref<EntryContext | null>(null) }
const netText = computed(() => fmt(overview.value.kpis.net))
</script>

<template>
  <main v-if="empty" class="frame overview overview-empty">
    <div class="board">
      <section class="tile wealth" aria-labelledby="wealth-title">
        <div class="wealth-head">
          <h1 id="wealth-title" class="label">Net worth</h1>
          <p class="number hero-number"><span>0</span><span class="unit">SEK</span></p>
        </div>
        <EmptyState><FirstRun :accounts="entry?.accounts.length ?? 0" /></EmptyState>
      </section>
    </div>
    <StatusLine :sources="overview.sources" :updated-at="overview.updatedAt" />
  </main>
  <main v-else class="frame overview">
    <div class="board">
      <section class="tile wealth" aria-labelledby="wealth-title">
        <div class="wealth-head" :style="{ '--chars': netText.length + 2 }">
          <h1 id="wealth-title" class="label">Net worth</h1>
          <p class="number hero-number"><span>{{ netText }}</span><span class="unit">SEK</span></p>
          <p class="change">
            <span class="delta" :data-direction="overview.kpis.yearChange < 0 ? 'down' : 'up'">{{ percent(overview.kpis.yearChange, 1, true) }}</span>
            <span>12M</span>
          </p>
        </div>
        <div class="chart-head">
          <h2>History</h2>
          <div class="chart-key">
            <p class="key-item"><i class="band-key" aria-hidden="true" />Scenario range</p>
            <p v-if="tag" class="key-item" aria-live="polite">
              <i class="hatch" aria-hidden="true" /><span>{{ tag.label }}</span><strong>{{ money(tagTotal) }}</strong>
            </p>
          </div>
          <div class="chart-controls">
            <SegmentBar v-model="range" class="ranges" :options="RANGES" label="History range" />
            <div class="tag-control">
              <i class="hatch" aria-hidden="true" />
              <select v-model="tagId" aria-label="Spending tag" :data-active="tagId ? '' : undefined">
                <option value="">Spending tags</option>
                <option v-for="item in overview.tags" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </div>
          </div>
        </div>
        <StackedColumns :history="history" :forecast="forecast" :upside="upside" :downside="downside"
          :classes="overview.classes" :milestones="overview.milestones" :tag="tag"
          label="Monthly net worth in SEK. Use arrow keys to explore and Escape to dismiss the detail." />
        <div class="allocation" aria-labelledby="allocation-title">
          <div class="allocation-head">
            <h2 id="allocation-title">Allocation</h2>
            <span class="label">Assets</span>
          </div>
          <div class="allocation-bar" aria-hidden="true">
            <i v-for="asset in allocation" :key="asset.key" :style="{ '--swatch': `var(--${asset.key})`, 'flexGrow': asset.share }" />
          </div>
          <ul class="allocation-legend" aria-label="Asset classes and shares">
            <li v-for="asset in allocation" :key="asset.key">
              <i class="swatch" aria-hidden="true" :style="{ '--swatch': `var(--${asset.key})` }" />
              <NuxtLink :to="asset.to" :title="asset.title">{{ asset.label }}</NuxtLink>
              <span class="mono">{{ asset.text }}</span>
            </li>
          </ul>
        </div>
      </section>
      <MetricRow label="Key figures">
        <Metric v-for="figure in figures" :key="figure.label" v-bind="figure" />
      </MetricRow>
    </div>
    <StatusLine :sources="overview.sources" :updated-at="overview.updatedAt" />
  </main>
</template>
