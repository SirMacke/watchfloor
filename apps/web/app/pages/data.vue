<script setup lang="ts">
import type { CoverageState, DataResponse, Freshness, Source } from '#shared/types/dashboard'
import type { CloseResult } from '#shared/types/write'

/**
 * Data: what to do next, in the user's words. The month that waits to be closed and what it still lacks, the
 * four things one does here (add an account, import a file, enter a value, close a month), where every figure
 * comes from, and which months have a value for each account.
 */
useHead({ title: 'Data' })
const { data, refresh } = await useFetch<DataResponse>('/api/data')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Data status unavailable', fatal: true })
const board = computed(() => data.value!)

const STATUS: Record<Freshness, string> = { ok: 'Up to date', stale: 'Out of date', action: 'Login needed', manual: 'Entered by hand' }
/** How a source's figures arrive, in plain words. */
const HOW: Record<string, string> = { PSD2: 'Bank connection', API: 'Automatic', Import: 'File import', Manual: 'By hand' }
const STATES: Record<Exclude<CoverageState, 'idle'>, string> = {
  closed: 'Closed', backfill: 'Closed from old records', open: 'Has a value, not closed', unknown: 'No value', incomplete: 'A price or rate is missing',
}
/** What the row button leads to: the source's detail, with the ways to bring it up to date. */
const ACTION: Record<Freshness, string> = { action: 'Update', stale: 'Update', manual: 'Review', ok: 'Details' }
const legend = computed(() => (Object.keys(STATUS) as Freshness[]).map(key =>
  ({ key, count: board.value.sources.filter(source => source.state === key).length, text: STATUS[key].toLowerCase() })).filter(item => item.count))

// The month to close: the real state from the server. Closing posts to the same route as Close month.
const close = computed(() => board.value.close)
const open = computed(() => board.value.months.at(-1)!)
const target = computed(() => close.value.month ?? monthKey(open.value))
const missing = computed(() => new Set(close.value.missing))
const lacking = computed(() => board.value.accounts.filter(account => missing.value.has(account.id)))
const SHOWN = 6
const closing = ref(false)
const outcome = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const headline = computed(() => {
  const count = lacking.value.length, month = monthLabel(target.value, true)
  const need = count === 1 ? '1 account still needs' : `${count} accounts still need`
  if (close.value.month) return count ? `${need} a value for ${month}` : `${month} is ready to close`
  return count ? `${need} a value for ${month}` : close.value.latest ? `Everything up to ${monthLabel(close.value.latest, true)} is closed` : 'Nothing to close yet'
})
async function closeMonth() {
  if (!close.value.month) return
  closing.value = true
  outcome.value = null
  const month = close.value.month
  const result = await send<CloseResult>('POST', '/api/closes', { month })
  if (result.ok) {
    await refresh()
    outcome.value = result.data.complete
      ? { tone: 'ok', text: `${monthLabel(month, true)} is closed` }
      : { tone: 'stale', text: `${monthLabel(month, true)} is closed. The accounts without a value are recorded as missing.` }
  } else {
    outcome.value = { tone: 'error', text: result.error.message }
  }
  closing.value = false
}

const TASKS = [
  { title: 'Add an account', text: 'A bank account, a broker, a wallet, a company or a loan: anything with a value.',
    action: { label: 'Add account', to: '/entry/accounts?new' }, more: { label: 'All accounts', to: '/entry/accounts' } },
  { title: 'Import a file', text: 'Drop the export from your bank, broker or bookkeeping. You see everything before it is saved.',
    action: { label: 'Import file', to: '/entry/import' }, more: { label: 'How to get the file', to: '/help/import' } },
  { title: 'Enter a value', text: 'Type what an account was worth at the end of a month. Always enough when there is no file.',
    action: { label: 'Enter value', to: '/entry/value' } },
  { title: 'Close a month', text: 'Locks a finished month so its figures stop changing. You can still correct it later.',
    action: { label: 'Close month', to: '/entry/close' } },
]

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
type Account = DataResponse['accounts'][number]
function stateAt(account: Account, column: { key: string, at: number }): CoverageState {
  if (column.at < 0) return 'idle'
  return account.coverage[column.at] ?? 'idle'
}
/** Only the accounts that were open at some point of the year: one closed earlier (or opened later) has nothing to show. */
const rows = computed(() => board.value.accounts.filter(account => columns.value.some(column => stateAt(account, column) !== 'idle')))
const cellLabel = (account: Account, column: { key: string, at: number, label: string }) => {
  const state = stateAt(account, column)
  return `${account.name} · ${column.label} ${year.value} · ${state === 'idle' ? 'Not open' : STATES[state]}`
}
// The current month is the column that matters: start there on a phone and show that earlier months lie to the left.
const { scroller, toEnd } = useScrollCue({ end: true })
watch(year, () => nextTick(toEnd))

const dialog = ref<HTMLDialogElement | null>(null)
const active = ref<Source | null>(null)
const linked = computed(() => board.value.accounts.filter(account => account.source === active.value?.name && !account.closed))
function inspect(source: Source) {
  active.value = source
  dialog.value?.showModal()
}
</script>

<template>
  <main class="frame detail workspace data-page">
    <header class="detail-head"><h1>Data</h1><EntryLinks /><span class="period mono">{{ snapshotDate(board.updatedAt) }}</span></header>
    <section v-if="!board.accounts.length" class="tile empty-tile" aria-label="Data">
      <EmptyState title="Nothing here yet" text="Everything Watchfloor shows comes from what you add here. Start with an account, then enter its value or import a file."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }, { label: 'Import file', to: '/entry/import' }]" />
    </section>
    <template v-else>
      <section class="tile month-tile" aria-labelledby="next-title">
        <div class="month-main">
          <p class="label">{{ close.month ? 'Next to close' : 'Month in progress' }} · {{ monthLabel(target, true) }}</p>
          <h2 id="next-title">{{ headline }}</h2>
          <p v-if="close.month && lacking.length" class="month-copy">
            Enter what each was worth at the end of the month, or import a file that covers it. You can also close now:
            the accounts without a value are then recorded as missing, and you can correct the month later.
          </p>
          <p v-else-if="close.month" class="month-copy">
            Every account has a value. Closing locks the month's figures so your history stops changing. You can still correct a closed month later.
          </p>
          <p v-else class="month-copy">
            {{ monthLabel(target, true) }} can be closed when the month has ended. Until then you can keep its values up to date.
          </p>
          <p v-if="close.waiting > 1" class="month-copy">
            {{ close.waiting }} finished months are not closed yet. They are shown as they stand today and marked "not closed" in the charts.
            <NuxtLink class="quiet-link" to="/entry/close">Close earlier months</NuxtLink>
          </p>
          <div class="close-actions">
            <button v-if="close.month" type="button" class="action-button close-button" :class="{ quiet: lacking.length }" :disabled="closing" :aria-busy="closing" @click="closeMonth">
              {{ closing ? 'Closing…' : 'Close ' + monthLabel(close.month, true) + (lacking.length ? ' anyway' : '') }}
            </button>
            <span v-if="outcome" class="status-item" :class="outcome.tone === 'error' ? 'action' : outcome.tone" role="status"><i class="lamp" />{{ outcome.text }}</span>
          </div>
        </div>
        <div class="month-side">
          <div class="close-summary">
            <div><strong class="number">{{ close.valued }}<small> / {{ close.total }}</small></strong><span class="reconciled">accounts have a value</span></div>
          </div>
          <div class="close-track" aria-hidden="true">
            <i v-for="index in close.total" :key="index" :class="{ done: index <= close.valued }" />
          </div>
          <ul v-if="lacking.length" class="lacking" aria-label="Accounts without a value">
            <li v-for="account in lacking.slice(0, SHOWN)" :key="account.id">
              <span :title="account.name">{{ account.name }}</span>
              <NuxtLink class="quiet-link" :to="{ path: '/entry/value', query: { account: account.slug, month: target } }" :aria-label="'Enter value for ' + account.name">Enter value</NuxtLink>
            </li>
            <li v-if="lacking.length > SHOWN" class="lacking-more">
              and {{ lacking.length - SHOWN }} more, marked "No value" in the table below
            </li>
          </ul>
          <p v-else class="lacking-none"><i class="lamp ok" aria-hidden="true" />No account is missing a value.</p>
        </div>
      </section>

      <section class="task-grid" aria-label="What you can do here">
        <article v-for="(task, index) in TASKS" :key="task.title" class="task-card">
          <span class="task-number mono" aria-hidden="true">{{ index + 1 }}</span>
          <h2>{{ task.title }}</h2>
          <p>{{ task.text }}</p>
          <div class="task-actions">
            <NuxtLink class="pill" :class="{ 'pill-plain': index === 3 }" :to="task.action.to">
              <svg v-if="index !== 3" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>{{ task.action.label }}
            </NuxtLink>
            <NuxtLink v-if="task.more" class="quiet-link" :to="task.more.to">{{ task.more.label }}</NuxtLink>
          </div>
        </article>
      </section>

      <div class="data-grid">
        <section class="tile source-panel" aria-labelledby="sources-title">
          <div class="section-line"><h2 id="sources-title">Where the figures come from</h2></div>
          <p class="section-help">One line per bank, broker or other source, and how fresh its latest figures are.</p>
          <table class="source-table">
            <thead>
              <tr><th scope="col">Source</th><th scope="col">How</th><th scope="col">Last update</th><th scope="col"><span class="sr">Action</span></th></tr>
            </thead>
            <tbody>
              <tr v-for="source in board.sources" :key="source.name">
                <th scope="row">
                  <div class="source-name">
                    <i class="lamp" :class="source.state" :title="STATUS[source.state]" role="img" :aria-label="STATUS[source.state]" />
                    <span>{{ source.name }}</span>
                  </div>
                </th>
                <td class="method">{{ HOW[source.method] ?? source.method }}</td>
                <td class="mono">{{ source.age }} ago</td>
                <td>
                  <button type="button" class="source-action" :class="source.state" :aria-label="ACTION[source.state] + ' · ' + source.name"
                    aria-haspopup="dialog" @click="inspect(source)">{{ ACTION[source.state] }}</button>
                </td>
              </tr>
            </tbody>
          </table>
          <ul class="source-legend" aria-label="Source status">
            <li v-for="item in legend" :key="item.key" class="status-item" :class="item.key"><i class="lamp" /><span>{{ item.count }} {{ item.text }}</span></li>
          </ul>
        </section>
        <section class="close-panel" aria-labelledby="months-title">
          <div class="section-line coverage-heading">
            <h2 id="months-title">Month by month</h2>
            <select v-model.number="year" aria-label="Year" class="year-select">
              <option v-for="option in years" :key="option" :value="option">{{ option }}</option>
            </select>
          </div>
          <p class="section-help">Does each account have a value for each month? A dashed box is a month to fill in: click it to enter the value.</p>
          <div ref="scroller" class="matrix-scroll scroll-cue sticky-first" tabindex="0" role="region" aria-label="Values per account and month">
            <table class="matrix">
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th v-for="column in columns" :key="column.month" scope="col"
                    :class="{ 'current-month': column.current, 'close-month': column.key === close.month }">{{ column.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="account in rows" :key="account.id">
                  <th scope="row" :title="account.name">{{ account.short }}</th>
                  <td v-for="column in columns" :key="column.month" :class="{ 'close-month': column.key === close.month }" :title="cellLabel(account, column)">
                    <NuxtLink v-if="stateAt(account, column) === 'unknown'" class="coverage-link"
                      :to="{ path: '/entry/value', query: { account: account.slug, month: column.key } }" :aria-label="cellLabel(account, column) + ' · enter value'">
                      <i class="coverage-mark unknown" />
                    </NuxtLink>
                    <i v-else-if="stateAt(account, column) !== 'idle'" class="coverage-mark" :class="stateAt(account, column)" role="img" :aria-label="cellLabel(account, column)" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <ul class="map-key">
            <li v-for="(label, key) in STATES" :key="key"><i class="coverage-mark" :class="key" />{{ label }}</li>
          </ul>
        </section>
      </div>
    </template>
    <dialog ref="dialog" aria-labelledby="dialog-title">
      <form method="dialog" class="dialog-head"><h2 id="dialog-title">{{ active?.name }}</h2><button aria-label="Close dialog" class="dismiss">×</button></form>
      <div v-if="active">
        <p class="dialog-meta"><i class="lamp" :class="active.state" />{{ STATUS[active.state] }} · {{ (HOW[active.method] ?? active.method).toLowerCase() }} · updated {{ active.age }} ago</p>
        <p class="dialog-description">{{ active.reason || active.detail }}</p>
        <div v-for="account in linked" :key="account.id" class="dialog-row">
          <span>{{ account.short }}</span>
          <span class="dialog-value"><b class="mono">{{ money(account.value) }}</b>
            <NuxtLink class="quiet-link" :to="{ path: '/entry/value', query: { account: account.slug } }" :aria-label="'Enter value for ' + account.name">Enter value</NuxtLink>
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
