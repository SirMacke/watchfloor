<script setup lang="ts">
import type { AssetClass, ClassHistory, OverviewResponse } from '#shared/types/dashboard'
import type { EntryContext } from '#shared/types/write'

useHead({ title: 'Overview' })
const { data } = await useFetch<OverviewResponse>('/api/overview')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Overview unavailable', fatal: true })
const overview = computed(() => data.value!)

const route = useRoute()
const router = useRouter()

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
  router.replace({ query: withClass({
    ...(tagId.value ? { tag: tagId.value } : {}), range: range.value || 'all', ...(showForecast.value ? {} : { forecast: '0' }),
  }, only.value) })
})

/**
 * Drill-down: one class shown alone in the History chart (`?class=brokerage`). The address holds the state, so
 * Back returns to all classes. A segment of the chart, a row of the change table and an entry of the allocation
 * all pick a class; picking the one that is shown, or Escape, goes back.
 */
const pickable = computed(() => overview.value.classes.map(asset => asset.key)
  .filter(key => overview.value.history.some(month => Number(month.assets[key]) !== 0)))
const only = computed(() => classFromQuery(route.query.class, pickable.value))
const isolate = (key: AssetClass | null) => router.push({ query: withClass(route.query, key) })
const pick = (key: AssetClass) => isolate(toggleClass(only.value, key))
const pickTitle = (key: AssetClass, name: string) => only.value === key ? 'Show all classes again' : `Show only ${name} in the chart`
function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !only.value || event.defaultPrevented) return
  // Escape inside a form control or an open dialog belongs to that control.
  if ((event.target as HTMLElement | null)?.closest?.('input, select, textarea, dialog[open]')) return
  isolate(null)
}
/**
 * On a touch screen the rows of the change table are too close for a finger, and a row tall enough would push
 * the chart off the first screen. There the table is read only; the chart and the allocation under it pick a class.
 */
const coarse = ref(false)
onMounted(() => { coarse.value = matchMedia('(pointer: coarse)').matches })
onMounted(() => window.addEventListener('keydown', onEscape))
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape))

/**
 * The class shown alone is stacked by the accounts in it. Their history is asked for when a class is picked
 * (and with the page, for a link to one); until it is here, or if it cannot be had, the class is one column a month.
 */
const requestFetch = useRequestFetch()
const { data: classHistory } = await useAsyncData('overview-class-history',
  () => only.value ? requestFetch<ClassHistory>(`/api/assets/${CLASS_SLUG[only.value]}/history`) : Promise.resolve(null), { watch: [only] })
const split = computed(() => only.value && classHistory.value?.asset === only.value ? classHistory.value : null)

const history = computed(() => overview.value.history.slice(-span(range.value)))
/**
 * The key under the split chart: the accounts that held something in the months on screen, in the order they are
 * stacked, with what they hold in the latest of those months. Each leads to its page.
 */
const accountKey = computed(() => {
  if (!split.value) return []
  const shown = new Set(history.value.map(monthKey))
  const months = split.value.history.filter(month => shown.has(monthKey(month)))
  return split.value.series.map((series, index) => ({ ...series, value: Number(months.at(-1)?.values[index] ?? 0), index }))
    .filter(series => months.some(month => Number(month.values[series.index]) !== 0))
})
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
    return { ...asset, value, share, text: percent(share, share < .0995 ? 1 : 0) }
  }).filter(asset => asset.value !== 0)
})
/** The class shown alone: its name, what it is worth now and the way to its own page. */
const focus = computed(() => {
  const asset = overview.value.classes.find(item => item.key === only.value)
  if (!asset) return null
  const held = allocation.value.find(item => item.key === asset.key)
  return { ...asset, value: Number(latest.value.assets[asset.key]), share: held?.text ?? '', to: '/assets/' + CLASS_SLUG[asset.key] }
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
  const rows: { key: string; asset?: AssetClass; label: string; name: string; swatch: string; values: number[] }[] = overview.value.classes.slice().reverse().map(asset => ({
    key: asset.key, asset: pickable.value.includes(asset.key) ? asset.key : undefined, label: asset.label, name: asset.name, swatch: `var(--${asset.key})`,
    values: spans.map(({ back }) => Number(latest.value.assets[asset.key]) - Number(then(back).assets[asset.key])),
  }))
  rows.push({ key: 'debt', label: 'Liabilities', name: 'Liabilities', swatch: '', values: spans.map(({ back }) => Number(then(back).debt) - Number(latest.value.debt)) })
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
          <p class="number hero-number"><span>0</span><span class="unit">{{ instanceCurrency() }}</span></p>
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
            <p class="number hero-number"><span>{{ netText }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
          </div>
          <table v-if="change.spans.length" class="change-table" :class="{ 'has-focus': only }">
            <caption class="visually-hidden">Change in net worth and in each asset class, in {{ instanceCurrency() }}</caption>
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
              <tr v-for="row in change.rows" :key="row.key" :class="{ 'is-focus': only === row.key }">
                <th scope="row">
                  <button v-if="row.asset && !coarse" type="button" class="class-pick" :aria-pressed="only === row.asset" :title="pickTitle(row.asset, row.name)" @click="pick(row.asset)">
                    <i class="swatch" aria-hidden="true" :style="{ '--swatch': row.swatch }" />{{ row.label }}
                  </button>
                  <template v-else>
                    <i class="swatch" :class="{ 'swatch-outline': !row.swatch }" aria-hidden="true" :style="row.swatch ? { '--swatch': row.swatch } : undefined" />{{ row.label }}
                  </template>
                </th>
                <td v-for="(value, index) in row.values" :key="index">{{ value ? signed(value) : '–' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="chart-head" :class="{ 'is-isolated': focus }">
          <h2 v-if="!focus">History</h2>
          <div v-else class="isolated-head" :style="{ '--swatch': `var(--${focus.key})` }">
            <button type="button" class="back-all" title="Back to all classes (Esc)" @click="isolate(null)">
              <i class="back-arrow" aria-hidden="true" />All classes
            </button>
            <h2><i class="swatch" aria-hidden="true" />{{ focus.name }}<span class="visually-hidden"> history</span></h2>
            <p class="mono isolated-value">{{ money(focus.value) }}<span v-if="focus.share"> · {{ focus.share }} of assets</span></p>
            <NuxtLink class="isolated-link" :to="focus.to">Open {{ focus.label }}<i class="account-arrow" aria-hidden="true" /></NuxtLink>
          </div>
          <div class="chart-key">
            <button v-if="overview.forecast.length" type="button" class="key-toggle" :aria-pressed="showForecast"
              title="Where net worth is heading if the plan holds. The band runs from the plan's downside to its upside scenario. Change the assumptions in Planning."
              @click="showForecast = !showForecast">
              <i class="band-key" aria-hidden="true" />Forecast<span v-if="!focus" class="key-note">downside to upside</span>
            </button>
            <div v-if="overview.tags.length && !focus" class="tag-control" title="Draws what a tagged set of purchases has cost on top of net worth. Tag purchases under Data › Tags.">
              <i class="hatch" aria-hidden="true" />
              <select v-model="tagId" aria-label="Spending tag" :data-active="tagId ? '' : undefined">
                <option value="">{{ tagId ? 'Hide the cost' : 'Show the cost of…' }}</option>
                <option v-for="item in overview.tags" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </div>
            <p v-if="tag && !focus" class="key-item key-explain" aria-live="polite">
              <strong>{{ money(tagTotal) }}</strong><span>Hatched caps: net worth without this spending</span>
            </p>
          </div>
          <SegmentBar v-model="range" class="ranges" :options="ranges" label="History range" />
        </div>
        <StackedColumns :history="history" :forecast="forecast" :upside="upside" :downside="downside"
          :classes="overview.classes" :milestones="overview.milestones" :tag="tag" :only="only" :accounts="split" @pick="pick" @open="router.push($event)"
          :label="focus && split
            ? `${focus.name} over time in ${instanceCurrency()}, stacked by account. Left and right arrows explore the months, up and down the accounts of a month; Enter opens that account. Escape goes back to all classes.`
            : focus
              ? `${focus.name} over time in ${instanceCurrency()}. Left and right arrows explore the months. Enter or Escape goes back to all classes.`
              : `Net worth over time in ${instanceCurrency()}, stacked by asset class. Left and right arrows explore the months, up and down the asset classes of a month; Enter shows that class alone. Escape dismisses the detail.`" />
        <ul v-if="focus" class="account-key" :aria-label="`Accounts in ${focus.name}, with their value in ${instanceCurrency()}`">
          <li v-for="item in accountKey" :key="item.label">
            <NuxtLink v-if="item.href" class="account-key-item" :to="item.href" :title="'Open ' + item.label">
              <i class="swatch" aria-hidden="true" :style="{ '--swatch': item.color }" /><span>{{ item.label }}</span><span class="mono">{{ item.value ? fmt(item.value) : '–' }}</span>
            </NuxtLink>
            <span v-else class="account-key-item" title="The part of the class's value that no account on record explains">
              <i class="swatch" aria-hidden="true" :style="{ '--swatch': item.color }" /><span>{{ item.label }}</span><span class="mono">{{ item.value ? fmt(item.value) : '–' }}</span>
            </span>
          </li>
        </ul>
        <div class="allocation" aria-labelledby="allocation-title">
          <div class="allocation-head">
            <h2 id="allocation-title">Allocation</h2>
            <p class="allocation-liquid" :title="'Liquid: cash, brokerage and crypto, which can be sold within days' + (Number(overview.kpis.accrued)
              ? `. Leaves out ${money(overview.kpis.accrued)} of accrued interest that is not paid out yet; net worth counts it` : '')">
              Liquid <b class="mono">{{ liquid.share }}</b><span class="mono">{{ liquid.amount }}</span>
            </p>
          </div>
          <div class="allocation-bar" :class="{ 'has-focus': only }" aria-hidden="true">
            <i v-for="asset in allocation" :key="asset.key" :class="{ 'is-focus': only === asset.key }" :title="pickTitle(asset.key, asset.name)"
              :style="{ '--swatch': `var(--${asset.key})`, 'flexGrow': asset.share }" @click="pick(asset.key)" />
          </div>
          <ul class="allocation-legend" :class="{ 'has-focus': only }" aria-label="Asset classes and shares" :style="{ '--classes': allocation.length }">
            <li v-for="asset in allocation" :key="asset.key" :class="{ 'is-focus': only === asset.key }">
              <button type="button" class="class-pick" :aria-pressed="only === asset.key" :title="pickTitle(asset.key, asset.name) + ' · ' + money(asset.value)" @click="pick(asset.key)">
                <i class="swatch" aria-hidden="true" :style="{ '--swatch': `var(--${asset.key})` }" />{{ asset.label }}
              </button>
              <span class="mono">{{ asset.text }}</span>
            </li>
          </ul>
        </div>
      </section>
    </div>
    <StatusLine :sources="overview.sources" :updated-at="overview.updatedAt" />
  </main>
</template>
