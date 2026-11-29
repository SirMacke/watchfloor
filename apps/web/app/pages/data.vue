<script setup lang="ts">
import type { CoverageState, DataResponse, Freshness, Source } from '#shared/types/dashboard'
import type { CloseResult } from '#shared/types/write'

useHead({ title: 'Data' })
const { data, refresh } = await useFetch<DataResponse>('/api/data')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Data status unavailable', fatal: true })
const board = computed(() => data.value!)

const STATUS: Record<Freshness, string> = { ok: 'OK', stale: 'Stale', action: 'Action', manual: 'Manual' }
const STATES: Record<CoverageState, string> = {
  closed: 'Closed', backfill: 'Backfilled', open: 'Open', unknown: 'No value', incomplete: 'Incomplete',
}
/** What the row button leads to: the source's detail, with the ways to bring it up to date. */
const ACTION: Record<Freshness, string> = { action: 'Update', stale: 'Update', manual: 'Review', ok: 'Details' }
const legend = computed(() => (Object.keys(STATUS) as Freshness[]).map(key =>
  ({ key, text: board.value.sources.filter(source => source.state === key).length + ' ' + STATUS[key] })))

// Month close: the real state from the server. Closing posts to the same route as Entry › Month close.
const close = computed(() => board.value.close)
const open = computed(() => board.value.months.at(-1)!)
const target = computed(() => close.value.month ?? monthKey(open.value))
const missing = computed(() => new Set(close.value.missing))
const firstMissing = computed(() => board.value.accounts.find(account => missing.value.has(account.id)))
const closing = ref(false)
const outcome = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
async function closeMonth() {
  if (!close.value.month) return
  closing.value = true
  outcome.value = null
  const month = close.value.month
  const result = await send<CloseResult>('POST', '/api/closes', { month })
  if (result.ok) {
    await refresh()
    outcome.value = result.data.complete
      ? { tone: 'ok', text: `${monthLabel(month)} closed · rev ${result.data.revision}` }
      : { tone: 'stale', text: `${monthLabel(month)} closed with gaps · rev ${result.data.revision}` }
  } else {
    outcome.value = { tone: 'error', text: result.error.message }
  }
  closing.value = false
}

const years = computed(() => [...new Set(board.value.months.map(month => month.year))].sort((a, b) => b - a))
const year = ref(open.value.year)
const currentYear = computed(() => year.value === open.value.year)
const columns = computed(() => Array.from({ length: currentYear.value ? open.value.month : 12 }, (_, index) => {
  const month = index + 1
  return {
    month, label: MON[index]!, key: monthKey({ year: year.value, month }), current: currentYear.value && month === open.value.month,
    at: board.value.months.findIndex(item => item.year === year.value && item.month === month),
  }
}))
function stateAt(account: DataResponse['accounts'][number], column: { key: string, at: number }): CoverageState {
  // The month waiting to be closed: has the account a value for it yet?
  if (column.key === close.value.month) return missing.value.has(account.id) ? 'unknown' : 'open'
  return column.at < 0 ? 'unknown' : account.coverage[column.at] ?? 'unknown'
}
const cellLabel = (account: DataResponse['accounts'][number], column: { key: string, at: number, label: string }) =>
  `${account.name} · ${column.label} ${year.value} · ${STATES[stateAt(account, column)]}`
// The current month is the column that matters: start there on a phone and show that earlier months lie to the left.
const { scroller, toEnd } = useScrollCue({ end: true })
watch(year, () => nextTick(toEnd))

const dialog = ref<HTMLDialogElement | null>(null)
const active = ref<Source | null>(null)
const linked = computed(() => board.value.accounts.filter(account => account.source === active.value?.name))
function inspect(source: Source) {
  active.value = source
  dialog.value?.showModal()
}
</script>

<template>
  <main class="frame detail workspace">
    <header class="detail-head"><h1>Data</h1><EntryLinks /><span class="period mono">{{ snapshotDate(board.updatedAt) }}</span></header>
    <section v-if="!board.accounts.length" class="tile empty-tile" aria-label="Data">
      <EmptyState title="No sources yet" text="This page shows where each figure comes from and which months are closed. Start with an account."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }, { label: 'Import file', to: '/entry/import' }]" />
    </section>
    <div v-else class="data-grid">
      <section class="tile source-panel" aria-labelledby="sources-title">
        <div class="section-line"><h2 id="sources-title">Sources</h2><span class="micro mono">{{ board.sources.length }} sources</span></div>
        <table class="source-table">
          <thead>
            <tr><th scope="col">Source</th><th scope="col">Method</th><th scope="col">Updated</th><th scope="col"><span class="sr">Action</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="source in board.sources" :key="source.name">
              <th scope="row">
                <div class="source-name">
                  <i class="lamp" :class="source.state" :title="STATUS[source.state]" role="img" :aria-label="STATUS[source.state]" />
                  <span>{{ source.name }}</span>
                </div>
              </th>
              <td class="method">{{ source.method }}</td>
              <td class="mono">{{ source.age }}</td>
              <td>
                <button type="button" class="source-action" :class="source.state" :aria-label="ACTION[source.state] + ' · ' + source.name"
                  aria-haspopup="dialog" @click="inspect(source)">{{ ACTION[source.state] }}</button>
              </td>
            </tr>
          </tbody>
        </table>
        <ul class="source-legend" aria-label="Source status">
          <li v-for="item in legend" :key="item.key" class="status-item" :class="item.key"><i class="lamp" /><span>{{ item.text }}</span></li>
        </ul>
      </section>
      <section class="close-panel" aria-labelledby="close-title">
        <div class="section-line"><h2 id="close-title">Month close</h2><span class="micro mono">{{ monthLabel(target) }}</span></div>
        <div class="close-summary">
          <div><strong class="number">{{ close.valued }}<small> / {{ close.total }}</small></strong><span class="reconciled">accounts have a value</span></div>
          <span v-if="close.month" class="status-item" :class="close.missing.length ? 'stale' : 'ok'">
            <i class="lamp" />{{ close.missing.length ? 'Open' : 'Ready to close' }}
          </span>
          <span v-else class="status-item">Month in progress</span>
        </div>
        <div class="close-track" aria-hidden="true">
          <i v-for="account in board.accounts" :key="account.id" :class="{ done: !missing.has(account.id) }" />
        </div>
        <div class="section-line coverage-heading">
          <h3>Coverage</h3>
          <select v-model.number="year" aria-label="Coverage year" class="year-select">
            <option v-for="option in years" :key="option" :value="option">{{ option }}</option>
          </select>
        </div>
        <div ref="scroller" class="matrix-scroll scroll-cue sticky-first" tabindex="0" role="region" aria-label="Account coverage by month">
          <table class="matrix">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th v-for="column in columns" :key="column.month" scope="col"
                  :class="{ 'current-month': column.current, 'close-month': column.key === close.month }">{{ column.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="account in board.accounts" :key="account.id">
                <th scope="row" :title="account.name">{{ account.short }}</th>
                <td v-for="column in columns" :key="column.month" :class="{ 'close-month': column.key === close.month }" :title="cellLabel(account, column)">
                  <i class="coverage-mark" :class="stateAt(account, column)" role="img" :aria-label="cellLabel(account, column)" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul class="map-key">
          <li v-for="(label, key) in STATES" :key="key"><i class="coverage-mark" :class="key" />{{ label }}</li>
        </ul>
        <div class="map-foot">
          <p v-if="close.month && close.missing.length" class="close-note">
            {{ close.missing.length }} {{ close.missing.length === 1 ? 'account has' : 'accounts have' }} no value for {{ monthLabel(close.month) }}.
            Closing now records {{ close.missing.length === 1 ? 'it as a gap' : 'them as gaps' }}.
            <NuxtLink v-if="firstMissing" class="quiet-link" :to="{ path: '/entry/value', query: { account: firstMissing.id, month: close.month } }">Enter value</NuxtLink>
          </p>
          <p v-else-if="close.month" class="close-note">Every account has a value for {{ monthLabel(close.month) }}. Closing locks the month's figures.</p>
          <p v-else class="close-note">
            {{ close.latest ? monthLabel(close.latest) + ' is closed.' : 'Nothing to close yet.' }} {{ monthLabel(target) }} can be closed when the month has ended.
            <NuxtLink class="quiet-link" to="/entry/close">Month close</NuxtLink>
          </p>
          <div class="close-actions">
            <span v-if="outcome" class="status-item" :class="outcome.tone === 'error' ? 'action' : outcome.tone" role="status"><i class="lamp" />{{ outcome.text }}</span>
            <button v-if="close.month" type="button" class="action-button close-button" :disabled="closing" :aria-busy="closing" @click="closeMonth">
              {{ closing ? 'Closing…' : 'Close ' + monthLabel(close.month) }}
            </button>
          </div>
        </div>
      </section>
    </div>
    <dialog ref="dialog" aria-labelledby="dialog-title">
      <form method="dialog" class="dialog-head"><h2 id="dialog-title">{{ active?.name }}</h2><button aria-label="Close dialog" class="dismiss">×</button></form>
      <div v-if="active">
        <p class="dialog-meta"><i class="lamp" :class="active.state" />{{ active.method }} · {{ STATUS[active.state] }} · {{ active.age }}</p>
        <p class="dialog-description">{{ active.reason || active.detail }}</p>
        <div v-for="account in linked" :key="account.id" class="dialog-row">
          <span>{{ account.short }}</span>
          <span class="dialog-value"><b class="mono">{{ money(account.value) }}</b>
            <NuxtLink class="quiet-link" :to="{ path: '/entry/value', query: { account: account.id } }" :aria-label="'Enter value for ' + account.name">Enter value</NuxtLink>
          </span>
        </div>
        <div v-if="linked.length" class="dialog-actions">
          <span class="micro">Bring it up to date with a new value or a statement file.</span>
          <NuxtLink class="action-button" to="/entry/import">Import file</NuxtLink>
        </div>
      </div>
    </dialog>
  </main>
</template>
