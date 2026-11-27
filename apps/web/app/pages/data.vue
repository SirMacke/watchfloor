<script setup lang="ts">
import type { CoverageState, DataResponse, Freshness, Source } from '#shared/types/dashboard'

useHead({ title: 'Data' })
const { data } = await useFetch<DataResponse>('/api/data')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Data status unavailable', fatal: true })
const board = computed(() => data.value!)

const STATUS: Record<Freshness, string> = { ok: 'OK', stale: 'Stale', action: 'Action', manual: 'Manual' }
const STATES: Record<Exclude<CoverageState, 'open'>, string> = {
  closed: 'Closed', backfill: 'Backfilled', unknown: 'Unknown', incomplete: 'Incomplete',
}

// Source actions and reconciliation are local to this view until the write API exists.
const sources = ref<Source[]>(board.value.sources.map(source => ({ ...source })))
const byName = (name: string) => sources.value.find(source => source.name === name)
const reconciled = ref(new Set(board.value.accounts.filter(account => byName(account.source)?.state === 'ok').map(account => account.name)))
const monthClosed = ref(false)
const actionOf = (source: Source) => source.state === 'action' ? 'Log in' : source.state === 'stale' ? 'Import' : 'Review'
const legend = computed(() => (Object.keys(STATUS) as Freshness[]).map(key =>
  ({ key, text: sources.value.filter(source => source.state === key).length + ' ' + STATUS[key] })))

const open = computed(() => board.value.months.at(-1)!)
const years = computed(() => [...new Set(board.value.months.map(month => month.year))].sort((a, b) => b - a))
const year = ref(open.value.year)
const currentYear = computed(() => year.value === open.value.year)
const columns = computed(() => Array.from({ length: currentYear.value ? open.value.month : 12 }, (_, index) => {
  const month = index + 1
  return {
    month, label: MON[index]!, current: currentYear.value && month === open.value.month,
    at: board.value.months.findIndex(item => item.year === year.value && item.month === month),
  }
}))
function stateAt(coverage: CoverageState[], at: number): Exclude<CoverageState, 'open'> {
  const state = at < 0 ? 'unknown' : coverage[at] ?? 'unknown'
  return state === 'open' ? 'closed' : state
}

const dialog = ref<HTMLDialogElement | null>(null)
const active = ref<Source | null>(null)
const linked = computed(() => board.value.accounts.filter(account => account.source === active.value?.name))
const remedy = computed(() => active.value?.state === 'action' ? 'Simulate login'
  : active.value?.state === 'stale' ? 'Import demo statement' : null)
function inspect(source: Source) {
  active.value = source
  dialog.value?.showModal()
}
function resolve() {
  if (!active.value) return
  Object.assign(active.value, { state: 'ok', age: 'Now', reason: undefined })
  dialog.value?.close()
}
function reconcile(name: string, sourceName: string, event: Event) {
  const box = event.target as HTMLInputElement
  const source = byName(sourceName)
  // An account cannot be reconciled while its source needs attention.
  if (box.checked && source && ['action', 'stale'].includes(source.state)) {
    box.checked = false
    return inspect(source)
  }
  const next = new Set(reconciled.value)
  if (box.checked) next.add(name)
  else next.delete(name)
  reconciled.value = next
}
const complete = computed(() => board.value.accounts.length > 0 && reconciled.value.size === board.value.accounts.length)
</script>

<template>
  <main class="frame detail workspace">
    <header class="detail-head"><h1>Data</h1><EntryLinks /><span class="period mono">{{ snapshotDate(board.updatedAt) }}</span></header>
    <section v-if="!sources.length && !board.accounts.length" class="tile empty-tile" aria-label="Data">
      <EmptyState :actions="[{ label: 'Add account', to: '/entry/accounts?new' }, { label: 'Import', to: '/entry/import' }]" />
    </section>
    <div v-else class="data-grid">
      <section class="tile source-panel" aria-labelledby="sources-title">
        <div class="section-line"><h2 id="sources-title">Sources</h2><span class="micro mono">{{ sources.length }} sources</span></div>
        <table class="source-table">
          <thead>
            <tr><th scope="col">Source</th><th scope="col">Method</th><th scope="col">Updated</th><th scope="col"><span class="sr">Action</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="source in sources" :key="source.name">
              <th scope="row">
                <div class="source-name">
                  <i class="lamp" :class="source.state" :title="STATUS[source.state]" role="img" :aria-label="STATUS[source.state]" />
                  <span>{{ source.name }}</span>
                </div>
              </th>
              <td class="method">{{ source.method }}</td>
              <td class="mono">{{ source.age }}</td>
              <td>
                <button type="button" class="source-action" :class="source.state" :aria-label="actionOf(source) + ' · ' + source.name"
                  @click="inspect(source)">{{ actionOf(source) }}</button>
              </td>
            </tr>
          </tbody>
        </table>
        <ul class="source-legend" aria-label="Source status">
          <li v-for="item in legend" :key="item.key" class="status-item" :class="item.key"><i class="lamp" /><span>{{ item.text }}</span></li>
        </ul>
      </section>
      <section class="close-panel" aria-labelledby="close-title">
        <div class="section-line"><h2 id="close-title">Monthly close</h2><span class="micro mono">{{ monthName(open) }}</span></div>
        <div class="close-summary">
          <div><strong class="number">{{ reconciled.size }}<small> / {{ board.accounts.length }}</small></strong><span class="reconciled">reconciled</span></div>
          <span class="status-item" :class="monthClosed ? 'ok' : 'stale'"><i class="lamp" />{{ monthClosed ? 'Closed' : 'Open' }}</span>
        </div>
        <div class="close-track" aria-hidden="true">
          <i v-for="account in board.accounts" :key="account.name" :class="{ done: reconciled.has(account.name) }" />
        </div>
        <div class="section-line coverage-heading">
          <h3>Coverage</h3>
          <select v-model.number="year" aria-label="Coverage year" class="year-select">
            <option v-for="option in years" :key="option" :value="option">{{ option }}</option>
          </select>
        </div>
        <div class="matrix-scroll" tabindex="0" aria-label="Account coverage and current close">
          <table class="matrix">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th v-for="column in columns" :key="column.month" scope="col" :class="{ 'current-month': column.current }">{{ column.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="account in board.accounts" :key="account.name">
                <th scope="row" :title="account.name">{{ account.short }}</th>
                <td v-for="column in columns" :key="column.month"
                  :title="column.current && !monthClosed ? undefined : `${account.name} · ${column.label} ${year} · ${STATES[stateAt(account.coverage, column.at)]}`">
                  <input v-if="column.current && !monthClosed" class="reconcile" type="checkbox" :checked="reconciled.has(account.name)"
                    :aria-label="'Reconcile ' + account.name" @change="reconcile(account.name, account.source, $event)">
                  <i v-else class="coverage-mark" :class="stateAt(account.coverage, column.at)" role="img"
                    :aria-label="`${account.name} · ${column.label} ${year} · ${STATES[stateAt(account.coverage, column.at)]}`" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="map-foot">
          <ul class="map-key">
            <li v-for="(label, key) in STATES" :key="key"><i class="coverage-mark" :class="key" />{{ label }}</li>
          </ul>
          <button type="button" class="action-button" :disabled="monthClosed || !complete" @click="monthClosed = complete">
            {{ monthClosed ? 'Closed · rev 1' : 'Close month' }}
          </button>
        </div>
      </section>
    </div>
    <dialog ref="dialog" aria-labelledby="dialog-title">
      <form method="dialog" class="dialog-head"><h2 id="dialog-title">{{ active?.name }}</h2><button aria-label="Close" class="dismiss">×</button></form>
      <div v-if="active">
        <p class="dialog-meta"><i class="lamp" :class="active.state" />{{ active.method }} · {{ STATUS[active.state] }} · {{ active.age }}</p>
        <p class="dialog-description">{{ active.reason || active.detail }}</p>
        <div v-for="account in linked" :key="account.name" class="dialog-row"><span>{{ account.short }}</span><b class="mono">{{ money(account.value) }}</b></div>
        <button v-if="remedy" type="button" class="action-button dialog-action" @click="resolve">{{ remedy }}</button>
      </div>
    </dialog>
  </main>
</template>
