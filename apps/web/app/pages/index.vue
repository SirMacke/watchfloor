<script setup lang="ts">
import type { AssetClass, OverviewResponse } from '#shared/types/dashboard'
import type { EntryContext } from '#shared/types/write'

useHead({ title: 'Overview' })
const { data } = await useFetch<OverviewResponse>('/api/overview')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Overview unavailable', fatal: true })
const overview = computed(() => data.value!)

const route = useRoute()
const router = useRouter()
const ANCHORS: Record<AssetClass, string> = {
  cash: 'cash', broker: 'brokerage', company: 'companies', p2p: 'p2p', physical: 'physical', crypto: 'crypto',
}

/**
 * History ranges follow the data: each of 1, 3, 5, 10, 20 and 30 years that the history is longer than,
 * then "All". `0` stands for all months.
 */
const months = computed(() => overview.value.history.length)
const ranges = computed(() => [
  ...[1, 3, 5, 10, 20, 30].filter(years => years * 12 < months.value).map(years => ({ value: years * 12, label: years + 'Y' })),
  { value: 0, label: 'All' },
])
const known = (value: number) => ranges.value.some(option => option.value === value)
const span = (value: number) => value || months.value
/** Forecast months drawn next to a history of this length. */
const horizonFor = (shown: number) => shown <= 12 ? 6 : shown <= 36 ? 12 : 24

const tagId = ref(overview.value.tags.some(tag => tag.id === route.query.tag) ? String(route.query.tag) : '')
const tag = computed(() => overview.value.tags.find(item => item.id === tagId.value) ?? null)
const requested = route.query.range === 'all' ? 0 : Number(route.query.range)
const range = ref(route.query.range && known(requested) ? requested : known(60) ? 60 : 0)
const showForecast = ref(route.query.forecast !== '0')

/** Widen the range when the tag starts before the first visible month. */
function reveal() {
  const start = tag.value?.entries[0]?.month
  if (!start) return
  const visible = (value: number) => monthKey(overview.value.history.at(-span(value))!) <= start
  if (!visible(range.value)) range.value = ranges.value.find(option => span(option.value) > span(range.value) && visible(option.value))?.value ?? 0
}
if (!route.query.range) reveal()
onMounted(() => {
  if (!route.query.range && !tagId.value && innerWidth <= 620 && known(12)) range.value = 12
})
watch(tagId, reveal)
watch([tagId, range, showForecast], () => {
  router.replace({ query: {
    ...(tagId.value ? { tag: tagId.value } : {}), range: range.value || 'all', ...(showForecast.value ? {} : { forecast: '0' }),
  } })
})

const history = computed(() => overview.value.history.slice(-span(range.value)))
const horizon = computed(() => showForecast.value ? horizonFor(history.value.length) : 0)
const forecast = computed(() => overview.value.forecast.slice(0, horizon.value))
const upside = computed(() => overview.value.upside.slice(0, horizon.value).map(Number))
const downside = computed(() => overview.value.downside.slice(0, horizon.value).map(Number))
const tagTotal = computed(() => tag.value?.entries.reduce((sum, entry) => sum + Number(entry.amount), 0) ?? 0)

const latest = computed(() => overview.value.history.at(-1)!)
/** Classes that hold something now, with their share of assets. An unused class is not listed. */
const allocation = computed(() => {
  const total = overview.value.classes.reduce((sum, asset) => sum + Number(latest.value.assets[asset.key]), 0)
  return overview.value.classes.map((asset) => {
    const value = Number(latest.value.assets[asset.key]), share = total ? value / total : 0
    return { ...asset, value, share, to: '/accounts#' + ANCHORS[asset.key], title: asset.name + ' · ' + money(value),
      text: percent(share, share < .0995 ? 1 : 0) }
  }).filter(asset => asset.value !== 0)
})

/**
 * What moved: net worth now against one month, twelve months and five years ago, and the same per asset
 * class, listed like the columns (top of the stack first). Liabilities show as their effect on net worth.
 */
const change = computed(() => {
  const all = overview.value.history
  const spans = [{ label: '1 month', back: 1 }, { label: '12 months', back: 12 }, { label: '5 years', back: 60 }].filter(item => all.length > item.back)
  const then = (back: number) => all.at(-1 - back)!
  const net = spans.map(({ back }) => {
    const before = Number(then(back).net), diff = Number(latest.value.net) - before
    return { diff, rate: before > 0 ? diff / before : null }
  })
  const rows = overview.value.classes.slice().reverse().map(asset => ({
    key: asset.key as string, label: asset.label, swatch: `var(--${asset.key})`,
    values: spans.map(({ back }) => Number(latest.value.assets[asset.key]) - Number(then(back).assets[asset.key])),
  }))
  rows.push({ key: 'debt', label: 'Liabilities', swatch: '', values: spans.map(({ back }) => Number(then(back).debt) - Number(latest.value.debt)) })
  return { spans, net, rows: rows.filter(row => row.values.some(Boolean)) }
})
const rateText = (rate: number | null) => rate === null ? '' : percent(rate, Math.abs(rate) < .9995 ? 1 : 0, true)
const liquid = computed(() => ({ amount: money(overview.value.kpis.liquid), share: percent(overview.value.kpis.liquidShare) }))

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
        <div class="wealth-top">
          <div class="wealth-head" :style="{ '--chars': netText.length + 2 }">
            <h1 id="wealth-title" class="label">Net worth</h1>
            <p class="number hero-number"><span>{{ netText }}</span><span class="unit">SEK</span></p>
          </div>
          <table v-if="change.spans.length" class="change-table">
            <caption class="visually-hidden">Change in net worth and in each asset class, in SEK</caption>
            <thead>
              <tr>
                <th scope="col">Change</th>
                <th v-for="item in change.spans" :key="item.label" scope="col">{{ item.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr class="change-net">
                <th scope="row">Net worth</th>
                <td v-for="(cell, index) in change.net" :key="index">
                  <span class="delta" :data-direction="cell.diff < 0 ? 'down' : 'up'">{{ signed(cell.diff) }}</span>
                  <small>{{ rateText(cell.rate) }}</small>
                </td>
              </tr>
              <tr v-for="row in change.rows" :key="row.key">
                <th scope="row">
                  <i class="swatch" :class="{ 'swatch-outline': !row.swatch }" aria-hidden="true" :style="row.swatch ? { '--swatch': row.swatch } : undefined" />{{ row.label }}
                </th>
                <td v-for="(value, index) in row.values" :key="index">{{ value ? signed(value) : '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="chart-head">
          <h2>History</h2>
          <div class="chart-key">
            <button v-if="overview.forecast.length" type="button" class="key-toggle" :aria-pressed="showForecast"
              title="Where net worth is heading if the plan holds. The band runs from the plan's downside to its upside scenario. Change the assumptions in Planning."
              @click="showForecast = !showForecast">
              <i class="band-key" aria-hidden="true" />Forecast<span class="key-note">downside to upside</span>
            </button>
            <div v-if="overview.tags.length" class="tag-control" title="Draws what a tagged set of purchases has cost on top of net worth. Tag purchases under Data › Tags.">
              <i class="hatch" aria-hidden="true" />
              <select v-model="tagId" aria-label="Spending tag" :data-active="tagId ? '' : undefined">
                <option value="">{{ tagId ? 'Hide the cost' : 'Show the cost of…' }}</option>
                <option v-for="item in overview.tags" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </div>
            <p v-if="tag" class="key-item key-explain" aria-live="polite">
              <strong>{{ money(tagTotal) }}</strong><span>Hatched caps: net worth without this spending</span>
            </p>
          </div>
          <SegmentBar v-model="range" class="ranges" :options="ranges" label="History range" />
        </div>
        <StackedColumns :history="history" :forecast="forecast" :upside="upside" :downside="downside"
          :classes="overview.classes" :milestones="overview.milestones" :tag="tag"
          label="Net worth over time in SEK, stacked by asset class. Use arrow keys to explore and Escape to dismiss the detail." />
        <div class="allocation" aria-labelledby="allocation-title">
          <div class="allocation-head">
            <h2 id="allocation-title">Allocation</h2>
            <p class="allocation-liquid" title="Liquid: cash, brokerage and crypto, which can be sold within days">
              Liquid <b class="mono">{{ liquid.share }}</b><span class="mono">{{ liquid.amount }}</span>
            </p>
          </div>
          <div class="allocation-bar" aria-hidden="true">
            <i v-for="asset in allocation" :key="asset.key" :style="{ '--swatch': `var(--${asset.key})`, 'flexGrow': asset.share }" />
          </div>
          <ul class="allocation-legend" aria-label="Asset classes and shares" :style="{ '--classes': allocation.length }">
            <li v-for="asset in allocation" :key="asset.key">
              <i class="swatch" aria-hidden="true" :style="{ '--swatch': `var(--${asset.key})` }" />
              <NuxtLink :to="asset.to" :title="asset.title">{{ asset.label }}</NuxtLink>
              <span class="mono">{{ asset.text }}</span>
            </li>
          </ul>
        </div>
      </section>
    </div>
    <StatusLine :sources="overview.sources" :updated-at="overview.updatedAt" />
  </main>
</template>
