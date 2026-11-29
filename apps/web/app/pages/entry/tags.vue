<script setup lang="ts">
import type { CreatedResponse, EntryContext, EntryMovement, MovementsResponse } from '#shared/types/write'

useHead({ title: 'Tags · Data' })
const { data, refresh } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)
const route = useRoute()

const month = ref(String(route.query.month ?? context.value.currentMonth))
const { data: list, refresh: reload } = await useFetch<MovementsResponse>('/api/entry/movements', { query: { month }, key: 'entry-movements' })
const movements = computed(() => list.value?.movements ?? [])
const spendingOnly = ref(true)
const shown = computed(() => movements.value.filter(m => !spendingOnly.value || Number(m.amount) < 0))

const tagName = ref('')
const note = ref<{ tone: 'ok' | 'error', text: string } | null>(null)
const milestone = reactive({ date: '', label: '', tagId: '' })
const msNote = ref<{ tone: 'ok' | 'error', text: string } | null>(null)

async function addTag() {
  const r = await send<CreatedResponse>('POST', '/api/tags', { name: tagName.value })
  note.value = r.ok ? { tone: 'ok', text: 'Added' } : { tone: 'error', text: r.error.message }
  if (r.ok) { tagName.value = ''; await refresh() }
}
async function toggle(movement: EntryMovement, tagId: string) {
  const next = movement.tagIds.includes(tagId) ? movement.tagIds.filter(id => id !== tagId) : [...movement.tagIds, tagId]
  const r = await send('PUT', `/api/movements/${movement.id}/tags`, { tagIds: next })
  if (!r.ok) { note.value = { tone: 'error', text: r.error.message }; return }
  // useFetch data is shallow: replace the list so the chips re-render.
  if (list.value) list.value = { ...list.value, movements: list.value.movements.map(m => m.id === movement.id ? { ...m, tagIds: next } : m) }
}
async function addMilestone() {
  const r = await send<CreatedResponse>('POST', '/api/milestones', { date: milestone.date, label: milestone.label, tagId: milestone.tagId || null })
  msNote.value = r.ok ? { tone: 'ok', text: 'Added' } : { tone: 'error', text: r.error.message }
  if (r.ok) { Object.assign(milestone, { date: '', label: '', tagId: '' }); await refresh() }
}
async function removeMilestone(id: string) {
  const r = await send('DELETE', `/api/milestones/${id}`)
  if (r.ok) await refresh()
  else msNote.value = { tone: 'error', text: r.error.message }
}
const tagLabel = (id: string | null) => context.value.tags.find(t => t.id === id)?.name
watch(month, () => reload())
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Tags" help="A tag groups purchases that belong together (a holiday, a renovation) so you can see what they cost in total. Milestones mark dates on the history chart." />
    <div class="entry-grid">
      <section class="tile entry-panel" aria-label="Tags and milestones">
        <div class="entry-line"><h2>Tags</h2><span class="micro mono">{{ context.tags.length }}</span></div>
        <div v-if="context.tags.length" class="chips" aria-label="Tags">
          <span v-for="t in context.tags" :key="t.id" class="chip">{{ t.name }}</span>
        </div>
        <form class="fields" @submit.prevent="addTag">
          <EntryField label="Tag" for="t-name">
            <input id="t-name" v-model="tagName" maxlength="60" required placeholder="Name" autocomplete="off" enterkeyhint="done">
            <button type="submit" class="secondary">Add</button>
          </EntryField>
        </form>
        <EntryNote :tone="note?.tone" :text="note?.text" />

        <div class="entry-line rule"><h2>Milestones</h2><span class="micro mono">{{ context.milestones.length }}</span></div>
        <form class="fields" @submit.prevent="addMilestone">
          <EntryField label="Date" for="m-date"><input id="m-date" v-model="milestone.date" type="date" required></EntryField>
          <EntryField label="Label" for="m-label"><input id="m-label" v-model="milestone.label" maxlength="80" required autocomplete="off"></EntryField>
          <EntryField label="Tag" for="m-tag">
            <select id="m-tag" v-model="milestone.tagId"><option value="">—</option><option v-for="t in context.tags" :key="t.id" :value="t.id">{{ t.name }}</option></select>
            <button type="submit" class="secondary">Add</button>
          </EntryField>
        </form>
        <EntryNote :tone="msNote?.tone" :text="msNote?.text" />
        <ul v-if="context.milestones.length" class="event-list" aria-label="Milestones">
          <li v-for="m in [...context.milestones].reverse()" :key="m.id">
            <time :datetime="m.date">{{ shortDate(m.date) }}</time>
            <span class="event-point" aria-hidden="true" />
            <span><b class="event-title">{{ m.label }}</b><span v-if="tagLabel(m.tagId)" class="event-item">{{ tagLabel(m.tagId) }}</span></span>
            <button type="button" class="remove" :aria-label="'Delete ' + m.label" @click="removeMilestone(m.id)">×</button>
          </li>
        </ul>
      </section>

      <section class="entry-side" aria-labelledby="movements-title">
        <div class="entry-line">
          <h2 id="movements-title">Movements</h2>
          <div class="actions">
            <label class="note"><input v-model="spendingOnly" type="checkbox"> Spending</label>
            <input v-model="month" type="month" aria-label="Month" :max="context.currentMonth" placeholder="YYYY-MM" pattern="\d{4}-\d{2}">
          </div>
        </div>
        <div v-if="shown.length" class="entry-surface">
          <table class="entry-table movement-list" aria-label="Movements">
            <tbody>
              <tr v-for="m in shown" :key="m.id">
                <td class="mono muted">{{ dayOfMonth(m.date) }}</td>
                <td>{{ m.description }}<br><span class="micro">{{ m.account }}</span></td>
                <td class="num">{{ decimal(m.amount) }} <span class="micro">{{ m.currency }}</span></td>
                <td>
                  <div class="chips">
                    <button v-for="t in context.tags" :key="t.id" type="button" class="chip" :aria-pressed="m.tagIds.includes(t.id)"
                      @click="toggle(m, t.id)">{{ t.name }}</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="micro">No movements</p>
      </section>
    </div>
  </main>
</template>
