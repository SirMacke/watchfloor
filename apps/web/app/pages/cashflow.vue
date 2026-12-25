<script setup lang="ts">
import type { CashflowResponse } from '#shared/types/dashboard'

useHead({ title: 'Cash flow' })
const { data, refresh } = await useFetch<CashflowResponse>('/api/cashflow')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Cash flow unavailable', fatal: true })
const flow = computed(() => data.value!)

const WINDOW = 12
const tagId = ref(flow.value.tags[0]?.id ?? '')
const tag = computed(() => flow.value.tags.find(item => item.id === tagId.value) ?? null)
const tagTotal = computed(() => tag.value?.entries.reduce((sum, entry) => sum + Number(entry.amount), 0) ?? 0)

/** The latest twelve-month block that contains the tag's first purchase. Averages keep the latest block. */
const rows = computed(() => {
  const history = flow.value.history
  const start = tag.value?.entries[0]?.month
  let end = history.length
  while (start && end - WINDOW > 0 && monthKey(history[end - WINDOW]!) > start) end -= WINDOW
  return history.slice(Math.max(0, end - WINDOW), end)
})
/**
 * The chart holds finished months only. One that is not closed is drawn apart, and named in the key, when closed
 * months are on screen too; where none is closed, all are equally provisional and the note under the chart says so.
 */
const marks = useMonthMarks(() => rows.value, month => Number(month.income) + Number(month.spending ?? 0), { current: false })
const bars = computed(() => rows.value.map((month) => {
  const tagged = Number(tag.value?.entries.find(entry => entry.month === monthKey(month))?.amount ?? 0)
  const details: (readonly [string, string])[] = [['Net salary', money(month.salary)]]
  if (Number(month.other)) details.push([month.otherLabel ?? 'Other income', money(month.other)])
  const partial = month.spending === null ? undefined : month.partial
  details.push([partial ? 'Partial spending' : 'Spending', month.spending === null ? 'Incomplete' : money(month.spending)],
    ['Loan principal', money(month.amortization)])
  if (tagged && tag.value) details.push([tag.value.label, money(tagged)])
  return {
    year: month.year, month: month.month, income: Number(month.income),
    spending: month.spending === null ? null : Number(month.spending), rows: details, tagged,
    open: marks.provisional(month), status: marks.status(month), partial,
  }
}))
const windowLabel = computed(() => rows.value.length ? monthName(rows.value[0]!) + ' – ' + monthName(rows.value.at(-1)!) : '')
const topCategory = computed(() => Math.max(1, ...flow.value.categories.map(category => Number(category.monthly))))
/**
 * How many months of the averages are not closed yet. `all`: none of them is closed, which is how every instance
 * starts and no cause for alarm: one quiet line says the figures are provisional. Some closed and some not is worth
 * a count, since it tells months apart.
 */
const provisional = computed(() => {
  const count = flow.value.open
  if (!count) return null
  const all = count === Math.min(WINDOW, flow.value.history.length)
  return { all, text: count === 1 ? '1 of these months is not closed yet' : `${count} of these months are not closed yet` }
})
/** Months on screen whose spending is partial (D-0027): some cash accounts have no complete statement for them. */
const partialShown = computed(() => bars.value.filter(month => month.partial).length)
const stats = computed(() => [
  ['Income', flow.value.averages.income], ['Spending', flow.value.averages.spending], ['Saved', flow.value.averages.saved],
] as const)
</script>

<template>
  <main class="frame detail workspace">
    <header class="detail-head">
      <h1>Cash flow</h1>
      <span v-if="flow.history.length" class="period mono">{{ flow.period[0] }} – {{ flow.period[1] }}</span>
    </header>
    <section v-if="!flow.history.length" class="tile empty-tile" aria-label="Cash flow">
      <EmptyState title="No transactions yet" text="Cash flow is built from bank transactions. Import a statement to see income, spending and what was saved."
        :actions="[{ label: 'Import file', to: '/entry/import' }]" />
    </section>
    <section v-if="flow.history.length" class="tile flow-report" aria-labelledby="rate-title">
      <div class="flow-heading">
        <div>
          <h2 id="rate-title" class="label">Savings rate<span v-if="provisional" class="provisional-tag">Provisional</span></h2>
          <p class="number display-value">{{ percent(flow.averages.rate, 1) }}</p>
        </div>
        <dl class="flow-stats" aria-label="Trailing twelve-month averages">
          <div v-for="[label, value] in stats" :key="label">
            <dt>{{ label }}</dt>
            <dd><strong class="number">{{ fmt(value) }}</strong><small class="micro mono">{{ instanceCurrency() }} / month</small></dd>
          </div>
        </dl>
      </div>
      <div class="section-line flow-chart-head">
        <div><h2>Monthly</h2><span class="micro mono">{{ instanceCurrency() }}</span></div>
        <div class="series-key">
          <span><i class="swatch income-key" />Income</span><span><i class="swatch spend-key" />Spending</span>
          <span v-if="marks.key.value" class="state-key" title="Figures for this month can still change"><i class="swatch provisional-key" />{{ marks.key.value }}</span>
          <span v-if="partialShown"><i class="swatch partial-key" />Partial</span>
        </div>
        <div class="tag-control">
          <i class="hatch" />
          <select v-model="tagId" aria-label="Spending tag" :data-active="tagId ? '' : undefined">
            <option value="">Spending tags</option>
            <option v-for="item in flow.tags" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </div>
      </div>
      <FlowColumns :months="bars" label="Monthly income and spending. Use arrow keys for details." />
      <p v-if="provisional?.all" class="provisional-note">
        The figures are provisional until their months are closed.
        <NuxtLink class="quiet-link" to="/entry/close">Close a month</NuxtLink>
      </p>
      <p v-else-if="provisional" class="provisional-note">
        <b>{{ provisional.text }}.</b> The figures come from the transactions as they stand today and can still change.
        Closing a month locks it. <NuxtLink class="quiet-link" to="/entry/close">Close a month</NuxtLink>
      </p>
      <p v-if="partialShown" class="provisional-note">
        <b>Spending is partial in {{ partialShown }} of these months.</b> Some cash accounts have no complete statement
        for {{ partialShown === 1 ? 'it' : 'them' }}. Import their statements, or close accounts you no longer use.
        <NuxtLink class="quiet-link" to="/entry/import">Import file</NuxtLink>
      </p>
      <div class="chart-caption">
        <span class="micro mono">{{ windowLabel }}</span>
        <span class="tag-sum" aria-live="polite">
          <template v-if="tag"><i class="hatch" /><span>{{ tag.label }}</span><b class="mono">{{ money(tagTotal) }}</b></template>
        </span>
      </div>
    </section>
    <div v-if="flow.history.length" class="flow-bottom">
      <section class="tile lower-section" aria-labelledby="categories-title">
        <div class="section-line"><h2 id="categories-title">Categories</h2><span class="micro mono">{{ instanceCurrency() }} / month · 12M</span></div>
        <div class="category-list">
          <div v-for="category in flow.categories" :key="category.label" class="category-row">
            <span>{{ category.label }}</span>
            <span class="category-track"><i :style="{ width: Number(category.monthly) / topCategory * 100 + '%' }" /></span>
            <b class="mono">{{ fmt(category.monthly) }}</b>
          </div>
        </div>
      </section>
      <section class="lower-section basis" aria-labelledby="basis-title">
        <div class="section-line"><h2 id="basis-title">Projection inputs</h2><NuxtLink class="quiet-link" to="/planning">Planning ↗</NuxtLink></div>
        <dl class="basis-list">
          <div v-for="item in flow.basis" :key="item.label"><dt>{{ item.label }}</dt><dd class="basis-value">{{ item.value }}</dd></div>
        </dl>
      </section>
    </div>
    <OwnRules v-if="flow.history.length" :unclassified="flow.unclassified" :rules="flow.rules" :refresh="refresh" />
  </main>
</template>
