<script setup lang="ts">
import type { CloseResult, CorrectionResult, EntryContext } from '#shared/types/write'

useHead({ title: 'Close month · Data' })
const { data, refresh } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)

const closed = computed(() => new Set(context.value.closes.map(c => c.month)))
/** The oldest month after the last close, or last month when nothing is closed yet. */
const suggested = computed(() => {
  const latest = context.value.closes[0]?.month
  if (!latest) return previousMonth(context.value.currentMonth)
  const [y, m] = latest.split('-').map(Number) as [number, number]
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return next > context.value.currentMonth ? context.value.currentMonth : next
})
const route = useRoute()
// Data links here with the month it wants closed.
const asked = String(route.query.month ?? '')
const month = ref(/^\d{4}-\d{2}$/.test(asked) && asked <= context.value.currentMonth ? asked : suggested.value)
const reason = ref('')
const busy = ref<'close' | 'correct' | null>(null)
const closeNote = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const fixNote = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const STATE: Record<string, string> = { closed: 'ok', backfill: 'ok', incomplete: 'stale', unknown: 'stale' }
const STATE_TEXT: Record<string, string> = {
  closed: 'Closed', backfill: 'Closed from old records', incomplete: 'Closed, a price or rate was missing', unknown: 'Closed, an account had no value',
}

async function closeMonth() {
  busy.value = 'close'
  closeNote.value = null
  const r = await send<CloseResult>('POST', '/api/closes', { month: month.value })
  busy.value = null
  if (!r.ok) { closeNote.value = { tone: 'error', text: r.error.message }; return }
  closeNote.value = r.data.complete ? { tone: 'ok', text: `${monthLabel(r.data.month, true)} is closed` }
    : { tone: 'stale', text: `${monthLabel(r.data.month, true)} is closed. Accounts without a value are recorded as missing.` }
  await refresh()
  month.value = suggested.value
}
async function correct() {
  busy.value = 'correct'
  fixNote.value = null
  const r = await send<CorrectionResult>('POST', '/api/closes/corrections', { reason: reason.value })
  busy.value = null
  if (!r.ok) { fixNote.value = { tone: 'error', text: r.error.message }; return }
  const n = r.data.published.length
  fixNote.value = n ? { tone: 'ok', text: n === 1 ? '1 month updated' : `${n} months updated` } : { tone: 'stale', text: 'No change: the closed months already match' }
  if (n) reason.value = ''
  await refresh()
}
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Close month" help="Closing a month locks its figures as they stand now, so your history stops changing when new data arrives. Months that are not closed are shown as they stand today." />
    <div class="entry-grid">
      <section class="tile entry-panel" aria-label="Month close">
        <div>
          <p class="label status-item" :class="closed.has(month) ? 'ok' : 'stale'"><i class="lamp" aria-hidden="true" />{{ closed.has(month) ? 'Closed' : 'Not closed' }}</p>
          <p class="number figure-text">{{ monthLabel(month) }}</p>
        </div>
        <form class="fields" @submit.prevent="closeMonth">
          <EntryField label="Month" for="c-month" hint="Any finished month, the oldest first if several are waiting.">
            <input id="c-month" v-model="month" type="month" :max="context.currentMonth" required placeholder="YYYY-MM" pattern="\d{4}-\d{2}">
            <button type="submit" class="primary" :disabled="!!busy || closed.has(month)" :aria-busy="busy === 'close'">
              {{ busy === 'close' ? 'Closing…' : closed.has(month) ? 'Closed' : 'Close month' }}
            </button>
          </EntryField>
        </form>
        <EntryNote :tone="closeNote?.tone" :text="closeNote?.text" />
        <div class="entry-line rule"><h2 id="corrections-title">Correct a closed month</h2></div>
        <p class="entry-copy">A value arrived late or was wrong? Enter the right value first, then update here. Every closed month whose figures changed gets a new version; the old one is kept.</p>
        <form class="fields" aria-labelledby="corrections-title" @submit.prevent="correct">
          <EntryField label="Reason" for="c-reason" hint="A few words on why, kept with the new version.">
            <input id="c-reason" v-model="reason" class="grow" minlength="3" maxlength="300" required placeholder="e.g. late statement" autocomplete="off" enterkeyhint="done">
            <button type="submit" class="secondary" :disabled="!!busy || reason.trim().length < 3 || !context.closes.length" :aria-busy="busy === 'correct'">
              {{ busy === 'correct' ? 'Updating…' : 'Update closed months' }}
            </button>
          </EntryField>
        </form>
        <EntryNote :tone="fixNote?.tone" :text="fixNote?.text" />
      </section>
      <section class="entry-side" aria-labelledby="closes-title">
        <div class="entry-line"><h2 id="closes-title">Closed months</h2><span class="micro mono">{{ context.closes.length }} months · {{ instanceCurrency() }}</span></div>
        <div v-if="context.closes.length" class="entry-surface" tabindex="0" role="region" aria-label="Closed months">
          <table class="entry-table" aria-label="Closed months">
            <thead><tr><th scope="col">Month</th><th scope="col" title="How many times the month has been closed or corrected">Version</th><th class="num" scope="col">Net worth</th><th scope="col">Note</th></tr></thead>
            <tbody>
              <tr v-for="c in context.closes.slice(0, 24)" :key="c.month">
                <td><span class="status-item" :class="STATE[c.state] ?? 'stale'"><i class="lamp" :title="STATE_TEXT[c.state] ?? c.state" />{{ monthLabel(c.month) }}</span></td>
                <td class="mono muted">{{ c.revision }}</td>
                <td class="num">{{ c.net === null ? '—' : fmt(c.net) }}</td>
                <td class="muted">{{ c.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="entry-copy">No month is closed yet. Until then every month is shown as it stands today. Close a month once its accounts have values.</p>
      </section>
    </div>
  </main>
</template>
