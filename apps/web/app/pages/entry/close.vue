<script setup lang="ts">
import type { CloseResult, CorrectionResult, EntryContext } from '#shared/types/write'

useHead({ title: 'Close · Entry' })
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
const month = ref(suggested.value)
const reason = ref('')
const busy = ref(false)
const closeNote = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const fixNote = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const STATE: Record<string, string> = { closed: 'ok', backfill: 'ok', incomplete: 'stale', unknown: 'stale' }

async function closeMonth() {
  busy.value = true
  closeNote.value = null
  const r = await send<CloseResult>('POST', '/api/closes', { month: month.value })
  busy.value = false
  if (!r.ok) { closeNote.value = { tone: 'error', text: r.error.message }; return }
  closeNote.value = r.data.complete ? { tone: 'ok', text: `Closed · rev ${r.data.revision}` } : { tone: 'stale', text: `Closed incomplete · rev ${r.data.revision}` }
  await refresh()
  month.value = suggested.value
}
async function correct() {
  busy.value = true
  fixNote.value = null
  const r = await send<CorrectionResult>('POST', '/api/closes/corrections', { reason: reason.value })
  busy.value = false
  if (!r.ok) { fixNote.value = { tone: 'error', text: r.error.message }; return }
  const n = r.data.published.length
  fixNote.value = n ? { tone: 'ok', text: `${n} revised` } : { tone: 'stale', text: 'No change' }
  if (n) reason.value = ''
  await refresh()
}
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Close" />
    <div class="entry-grid">
      <section class="tile entry-panel" aria-label="Monthly close">
        <div>
          <p class="label status-item" :class="closed.has(month) ? 'ok' : 'stale'"><i class="lamp" aria-hidden="true" />{{ closed.has(month) ? 'Closed' : 'Open' }}</p>
          <p class="number figure-text">{{ monthLabel(month) }}</p>
        </div>
        <form class="fields" @submit.prevent="closeMonth">
          <EntryField label="Month" for="c-month">
            <input id="c-month" v-model="month" type="month" :max="context.currentMonth" required>
            <button type="submit" class="primary" :disabled="busy || closed.has(month)">{{ closed.has(month) ? 'Closed' : 'Close' }}</button>
          </EntryField>
        </form>
        <EntryNote :tone="closeNote?.tone" :text="closeNote?.text" />
        <form class="fields" @submit.prevent="correct">
          <EntryField label="Reason" for="c-reason">
            <input id="c-reason" v-model="reason" minlength="3" maxlength="300" required placeholder="Why" autocomplete="off">
            <button type="submit" class="secondary" :disabled="busy || reason.trim().length < 3 || !context.closes.length">Correct</button>
          </EntryField>
        </form>
        <EntryNote :tone="fixNote?.tone" :text="fixNote?.text" />
      </section>
      <section class="entry-side" aria-labelledby="closes-title">
        <div class="entry-line"><h2 id="closes-title">Closed</h2><span class="micro mono">{{ context.closes.length }} months · SEK</span></div>
        <div v-if="context.closes.length" class="entry-surface" tabindex="0" role="region" aria-label="Closed months">
          <table class="entry-table" aria-label="Closed months">
            <thead><tr><th scope="col">Month</th><th scope="col">Rev</th><th class="num" scope="col">Net worth</th><th scope="col">Reason</th></tr></thead>
            <tbody>
              <tr v-for="c in context.closes.slice(0, 24)" :key="c.month">
                <td><span class="status-item" :class="STATE[c.state] ?? 'stale'"><i class="lamp" :title="c.state" />{{ monthLabel(c.month) }}</span></td>
                <td class="mono muted">{{ c.revision }}</td>
                <td class="num">{{ c.net === null ? '—' : fmt(c.net) }}</td>
                <td class="muted">{{ c.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="micro">No closes yet</p>
      </section>
    </div>
  </main>
</template>
