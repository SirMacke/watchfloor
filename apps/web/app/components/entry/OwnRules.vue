<script setup lang="ts">
import type { OwnRule, OwnRuleFlow, UnclassifiedText } from '#shared/types/dashboard'

/**
 * Cash flow's own categorisation rules (D-0033): the window's unclassified imported texts, each with a way to make a
 * rule from it, and the rules with what they decide. Both lists are rows of the same shape, and the form opens in
 * its row. After a change the page reads its figures again (`refresh`).
 */
const props = defineProps<{ unclassified: UnclassifiedText[], rules: OwnRule[], refresh: () => Promise<unknown> }>()

/** Every spending category but `unclassified`, as the write API takes them. */
const CATEGORIES = ['housing', 'groceries', 'transport', 'health', 'leisure', 'restaurants', 'subscriptions', 'shopping', 'utilities', 'travel', 'fees', 'other']
const FLOWS: Record<OwnRuleFlow, string> = { transfer: 'Own transfer', tax: 'Tax', income: 'Income' }
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const count = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`

interface Row { key: string, text: string, sub: string, total?: string, match: string, target: string, rule?: OwnRule }
const lists = computed(() => {
  const texts = props.unclassified.map((item): Row => ({
    key: 'text:' + item.pattern, text: item.text, sub: count(item.count, 'payment'), total: fmt(item.total), match: item.pattern, target: '',
  }))
  const rules = props.rules.map((rule): Row => ({
    key: rule.id, text: rule.match, match: rule.match, target: rule.flow ? 'flow:' + rule.flow : rule.category ?? '', rule,
    sub: `→ ${rule.flow ? FLOWS[rule.flow] : capital(rule.category ?? '')} · ${count(rule.matched, 'transaction')}${rule.enabled ? '' : ' · off'}`,
  }))
  return [
    { id: 'unclassified', title: 'Unclassified', unit: instanceCurrency() + ' · 12M', rows: texts, empty: 'Every imported payment has a category.',
      help: 'Imported payments of the last 12 months that no rule gives a category, the most frequent first.' },
    // With nothing to make a rule from and no rule, the list of rules has nothing to say.
    ...(texts.length || rules.length
      ? [{ id: 'rules', title: 'Your rules', unit: '12M', rows: rules, empty: 'No rules yet. Categorise a payment to make the first.',
          help: 'Tried before the built-in rules, and applied to what you import later too.' }]
      : []),
  ]
})

/** The row whose form is open and what is typed in it; the rule waiting for a second click on Delete. */
const open = ref('')
const removing = ref('')
const draft = reactive({ match: '', target: '' })
/** Flows on offer: an own transfer, and the flow a rule made through the API already has. */
const flows = ref<OwnRuleFlow[]>(['transfer'])
const busy = ref(false)
const note = ref<{ key: string, text: string } | null>(null)

function start(row: Row) {
  Object.assign(draft, { match: row.match, target: row.target })
  flows.value = row.rule?.flow && row.rule.flow !== 'transfer' ? ['transfer', row.rule.flow] : ['transfer']
  open.value = row.key
  removing.value = ''
  note.value = null
  nextTick(() => document.getElementById('rule-match')?.focus())
}
/** Close the form; focus goes back to the row's first button. */
function close(key: string) {
  open.value = ''
  note.value = null
  nextTick(() => document.querySelector<HTMLElement>(`[data-rule="${CSS.escape(key)}"] button`)?.focus())
}
async function settle(key: string, result: Sent<unknown>) {
  if (result.ok) await props.refresh()
  busy.value = false
  if (!result.ok) return void (note.value = { key, text: result.error.message })
  removing.value = ''
  close(key)
}
async function save(row: Row) {
  busy.value = true
  const body = { match: draft.match, ...(draft.target.startsWith('flow:') ? { flow: draft.target.slice(5) } : { category: draft.target }) }
  await settle(row.key, row.rule ? await send('PATCH', `/api/rules/${row.rule.id}`, body) : await send('POST', '/api/rules', body))
}
/** The first click asks, the second deletes. */
async function remove(row: Row) {
  if (removing.value !== row.key) {
    removing.value = row.key
    note.value = null
    return
  }
  busy.value = true
  await settle(row.key, await send('DELETE', `/api/rules/${row.key}`))
}
</script>

<template>
  <div class="flow-bottom entry own-rules">
    <section v-for="list in lists" :key="list.id" class="lower-section" :class="[list.id, { tile: list.id === 'unclassified' }]"
      :aria-labelledby="list.id + '-title'">
      <div class="section-line"><h2 :id="list.id + '-title'">{{ list.title }}</h2><span class="micro mono">{{ list.unit }}</span></div>
      <p class="section-help">{{ list.rows.length ? list.help : list.empty }}</p>
      <ul v-if="list.rows.length" class="rule-list">
        <li v-for="row in list.rows" :key="row.key" :data-rule="row.key">
          <div class="rule-row">
            <span class="rule-text"><span>{{ row.text }}</span><small>{{ row.sub }}</small></span>
            <b v-if="row.total" class="mono">{{ row.total }}</b>
            <span v-if="open !== row.key" class="rule-actions">
              <button v-if="!row.rule" type="button" class="ghost" @click="start(row)">Categorise</button>
              <template v-else>
                <button type="button" class="ghost" @click="removing === row.key ? removing = '' : start(row)">
                  {{ removing === row.key ? 'Keep' : 'Edit' }}
                </button>
                <button type="button" class="ghost" :class="{ danger: removing === row.key }" :disabled="busy" @click="remove(row)">
                  {{ removing === row.key ? 'Yes, delete' : 'Delete' }}
                </button>
              </template>
            </span>
          </div>
          <form v-if="open === row.key" class="rule-form" @submit.prevent="save(row)" @keydown.esc="close(row.key)">
            <input id="rule-match" v-model="draft.match" required maxlength="120" aria-label="Words to match"
              autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">
            <select v-model="draft.target" required aria-label="Category">
              <option value="" disabled>Category…</option>
              <option v-for="category in CATEGORIES" :key="category" :value="category">{{ capital(category) }}</option>
              <option v-for="flow in flows" :key="flow" :value="'flow:' + flow">{{ FLOWS[flow] }}{{ flow === 'income' ? '' : ' (not spending)' }}</option>
            </select>
            <button type="submit" class="primary" :disabled="busy" :aria-busy="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
            <button type="button" class="ghost" @click="close(row.key)">Cancel</button>
            <span class="field-hint">Words in the payment's text, in order. * stands for any letters or digits.</span>
          </form>
          <EntryNote :tone="note?.key === row.key ? 'error' : null" :text="note?.key === row.key ? note.text : null" />
        </li>
      </ul>
    </section>
  </div>
</template>

<!-- Buttons, fields and notes as on the entry screens. -->
<style src="../../assets/entry.css"></style>
