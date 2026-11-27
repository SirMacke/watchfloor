<script setup lang="ts">
import type { CsvMapping, EntryContext, ImportParser, ImportPreview, ImportResult, InspectResponse } from '#shared/types/write'

useHead({ title: 'Import · Entry' })
const { data } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)

const STEPS = ['File', 'Map', 'Preview', 'Done'] as const
const step = ref(0)
const busy = ref(false)
const error = ref<string | null>(null)
const over = ref(false)
const fileName = ref('')
const content = ref('')
const parser = ref<ImportParser>('csv')
const inspected = ref<InspectResponse | null>(null)
const preview = ref<ImportPreview | null>(null)
const result = ref<ImportResult | null>(null)

const accounts = computed(() => context.value.accounts.filter(a => !a.closedOn))
const csv = reactive({ accountId: '', encoding: 'utf-8', dateFormat: '', numberFormat: 'auto', rowOrder: 'oldest-first',
  sign: 'inflow-positive', split: false,
  mapping: { date: '', amount: '', debit: '', credit: '', description: '', counterparty: '', currency: '', balance: '' } as Required<CsvMapping> })
const sie = reactive({ companyId: '', accountId: '', holderId: context.value.entities.find(e => e.kind === 'person')?.id ?? '',
  conditional: false, coveredThrough: '' })
const companies = computed(() => context.value.entities.filter(e => e.kind === 'company'))
const people = computed(() => context.value.entities.filter(e => e.kind === 'person'))
const MAP_FIELDS: { key: keyof CsvMapping; label: string; optional?: boolean }[] = [
  { key: 'date', label: 'Date' }, { key: 'description', label: 'Text', optional: true }, { key: 'counterparty', label: 'Party', optional: true },
  { key: 'currency', label: 'Currency', optional: true }, { key: 'balance', label: 'Balance', optional: true },
]

/** Guess a column by common header names (English and Swedish exports). */
function guess(columns: string[], ...names: string[]) {
  const lower = columns.map(c => c.toLowerCase().trim())
  const exact = names.map(n => lower.indexOf(n)).find(i => i >= 0)
  if (exact !== undefined) return columns[exact]!
  return columns.find(c => names.some(n => n.length > 4 && c.toLowerCase().includes(n))) ?? ''
}

async function pick(file: File | undefined) {
  if (!file) return
  error.value = null
  busy.value = true
  fileName.value = file.name
  content.value = await fileToBase64(file)
  parser.value = /\.(se|si|sie)$/i.test(file.name) ? 'sie4' : 'csv'
  inspected.value = null
  if (parser.value === 'csv') {
    const r = await send<InspectResponse>('POST', '/api/imports/inspect', { fileName: file.name, content: content.value })
    if (!r.ok) { error.value = r.error.message; busy.value = false; return }
    inspected.value = r.data
    const cols = r.data.columns
    Object.assign(csv.mapping, {
      date: guess(cols, 'bokföringsdag', 'date', 'datum', 'dag'), amount: guess(cols, 'amount', 'belopp'),
      debit: guess(cols, 'debit', 'uttag'), credit: guess(cols, 'credit', 'insättning'), description: guess(cols, 'description', 'text', 'beskrivning', 'meddelande'),
      counterparty: guess(cols, 'counterparty', 'mottagare', 'payee'), currency: cols.find(c => ['currency', 'valuta', 'valutakod', 'ccy'].includes(c.toLowerCase().trim())) ?? '', balance: guess(cols, 'balance', 'saldo'),
    })
    csv.split = !csv.mapping.amount && !!csv.mapping.debit && !!csv.mapping.credit
    csv.accountId ||= accounts.value[0]?.id ?? ''
  }
  busy.value = false
  step.value = 1
}
function onDrop(event: DragEvent) {
  over.value = false
  pick(event.dataTransfer?.files[0])
}

const request = computed(() => {
  const base = { fileName: fileName.value, content: content.value, parser: parser.value }
  if (parser.value === 'sie4') {
    return { ...base, sie: { holderId: sie.holderId, conditional: sie.conditional,
      ...(sie.companyId && sie.companyId !== 'new' ? { companyId: sie.companyId } : {}),
      ...(sie.accountId ? { accountId: sie.accountId } : {}), ...(sie.coveredThrough ? { coveredThrough: sie.coveredThrough } : {}) } }
  }
  const m = csv.mapping
  const mapping = Object.fromEntries(Object.entries({ date: m.date, description: m.description, counterparty: m.counterparty, currency: m.currency,
    balance: m.balance, ...(csv.split ? { debit: m.debit, credit: m.credit } : { amount: m.amount }) }).filter(([, v]) => v))
  return { ...base, csv: { accountId: csv.accountId, mapping, encoding: csv.encoding, numberFormat: csv.numberFormat, rowOrder: csv.rowOrder,
    signConvention: csv.sign, ...(csv.dateFormat ? { dateFormat: csv.dateFormat } : {}) } }
})

async function runPreview() {
  busy.value = true
  error.value = null
  const r = await send<ImportPreview>('POST', '/api/imports/preview', request.value)
  busy.value = false
  if (!r.ok) { error.value = r.error.message; return }
  preview.value = r.data
  step.value = 2
}
async function commit() {
  if (!preview.value) return
  busy.value = true
  error.value = null
  const r = await send<ImportResult>('POST', '/api/imports', { ...request.value, token: preview.value.token })
  busy.value = false
  if (!r.ok) { error.value = r.error.message; return }
  result.value = r.data
  step.value = 3
}
function restart() {
  Object.assign(csv.mapping, { date: '', amount: '', debit: '', credit: '', description: '', counterparty: '', currency: '', balance: '' })
  fileName.value = ''
  content.value = ''
  preview.value = null
  result.value = null
  step.value = 0
}
const newRows = computed(() => {
  if (!preview.value) return 0
  const c = preview.value.counts
  return Math.max(0, c.movements + c.observations + c.statementLines + c.contributions - preview.value.duplicates.existing)
})
const inserted = computed(() => result.value ? Object.values(result.value.inserted).reduce((a, b) => a + b, 0) + result.value.updated.statementLines : 0)
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Import" />
    <section class="tile entry-panel" aria-label="Import">
      <div class="entry-line">
        <ol class="steps">
          <li v-for="(label, i) in STEPS" :key="label" :class="{ done: i < step }" :aria-current="i === step ? 'step' : undefined">{{ label }}</li>
        </ol>
        <span class="micro mono">{{ fileName }}</span>
      </div>

      <label v-if="step === 0" class="drop" :class="{ over }" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
        <input type="file" accept=".csv,.txt,.se,.si,.sie" @change="pick(($event.target as HTMLInputElement).files?.[0])">
        <span><b>CSV</b> or <b>SIE4</b></span>
        <span class="micro">{{ busy ? 'Reading…' : 'Drop or choose' }}</span>
      </label>

      <form v-else-if="step === 1" class="entry-split" @submit.prevent="runPreview">
        <div class="fields">
          <EntryField label="Format">
            <div class="choice" role="group" aria-label="Parser">
              <button type="button" :aria-pressed="parser === 'csv'" @click="parser = 'csv'">CSV</button>
              <button type="button" :aria-pressed="parser === 'sie4'" @click="parser = 'sie4'">SIE4</button>
            </div>
          </EntryField>
          <template v-if="parser === 'csv'">
            <EntryField label="Account" for="i-account">
              <select id="i-account" v-model="csv.accountId" required><option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option></select>
            </EntryField>
            <EntryField label="Amount">
              <div class="choice" role="group" aria-label="Amount columns">
                <button type="button" :aria-pressed="!csv.split" @click="csv.split = false">One</button>
                <button type="button" :aria-pressed="csv.split" @click="csv.split = true">In/Out</button>
              </div>
              <template v-if="!csv.split">
                <select v-model="csv.mapping.amount" aria-label="Amount column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
              </template>
              <template v-else>
                <select v-model="csv.mapping.credit" aria-label="In column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
                <select v-model="csv.mapping.debit" aria-label="Out column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
              </template>
            </EntryField>
            <EntryField v-for="f in MAP_FIELDS" :key="f.key" :label="f.label" :for="'i-' + f.key">
              <select :id="'i-' + f.key" v-model="csv.mapping[f.key]" :required="!f.optional">
                <option v-if="f.optional" value="">—</option>
                <option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option>
              </select>
            </EntryField>
          </template>
          <template v-else>
            <EntryField label="Company" for="i-company">
              <select id="i-company" v-model="sie.companyId">
                <option value="">From file</option>
                <option v-for="c in companies" :key="c.id" :value="c.id">{{ c.name }}</option>
              </select>
            </EntryField>
            <EntryField label="Account" for="i-sie-account">
              <select id="i-sie-account" v-model="sie.accountId">
                <option value="">—</option>
                <option v-for="a in accounts.filter(a => a.reportingClass === 'company')" :key="a.id" :value="a.id">{{ a.name }}</option>
              </select>
            </EntryField>
            <EntryField label="Owner" for="i-holder">
              <select id="i-holder" v-model="sie.holderId" required><option v-for="p in people" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </EntryField>
            <EntryField label="Conditional" for="i-cond">
              <input id="i-cond" v-model="sie.conditional" type="checkbox"><span class="micro">2093</span>
            </EntryField>
            <EntryField label="Covered" for="i-covered"><input id="i-covered" v-model="sie.coveredThrough" type="date"></EntryField>
          </template>
        </div>
        <div class="rows">
          <template v-if="parser === 'csv'">
            <div class="fields">
              <EntryField label="Encoding" for="i-enc">
                <select id="i-enc" v-model="csv.encoding"><option value="utf-8">UTF-8</option><option value="cp1252">Windows-1252</option><option value="latin1">Latin-1</option></select>
              </EntryField>
              <EntryField label="Dates" for="i-df">
                <select id="i-df" v-model="csv.dateFormat"><option value="">Auto</option><option>YYYY-MM-DD</option><option>DD.MM.YYYY</option><option>DD/MM/YYYY</option><option>YYYYMMDD</option></select>
              </EntryField>
              <EntryField label="Numbers" for="i-nf">
                <select id="i-nf" v-model="csv.numberFormat"><option value="auto">Auto</option><option value="swedish">1 234,56</option><option value="decimal-dot">1234.56</option></select>
              </EntryField>
              <EntryField label="Order" for="i-order">
                <select id="i-order" v-model="csv.rowOrder"><option value="oldest-first">Oldest first</option><option value="newest-first">Newest first</option></select>
              </EntryField>
              <EntryField label="Sign" for="i-sign">
                <select id="i-sign" v-model="csv.sign"><option value="inflow-positive">In +</option><option value="outflow-positive">Out +</option></select>
              </EntryField>
            </div>
            <table v-if="inspected?.sample.length" class="entry-table" aria-label="First rows">
              <thead><tr><th v-for="c in inspected.columns" :key="c" scope="col">{{ c }}</th></tr></thead>
              <tbody><tr v-for="(row, i) in inspected.sample.slice(0, 4)" :key="i"><td v-for="(cell, j) in row" :key="j" class="muted">{{ cell }}</td></tr></tbody>
            </table>
          </template>
          <div class="actions">
            <EntryNote tone="error" :text="error" />
            <button type="button" class="ghost" @click="restart">Back</button>
            <button type="submit" class="primary" :disabled="busy">Preview</button>
          </div>
        </div>
      </form>

      <div v-else-if="step === 2 && preview" class="rows">
        <dl class="figures">
          <div><dt>New</dt><dd>{{ fmt(newRows) }}</dd></div>
          <div><dt>Duplicates</dt><dd>{{ fmt(preview.duplicates.existing) }}<small v-if="preview.duplicates.inFile">+{{ preview.duplicates.inFile }} in file</small></dd></div>
          <div><dt>{{ preview.parser === 'sie4' ? 'Months' : 'Rows' }}</dt><dd>{{ fmt(preview.parser === 'sie4' ? preview.months?.length ?? 0 : preview.rows) }}</dd></div>
          <div><dt>Range</dt><dd class="mono" style="font-size: 17px">{{ preview.dateRange ? preview.dateRange.from + ' – ' + preview.dateRange.to : '—' }}</dd></div>
        </dl>
        <p v-if="preview.alreadyImported" class="note stale"><i class="lamp stale" />Imported before</p>
        <p v-if="preview.company" class="note">{{ preview.company.name }}{{ preview.company.id ? '' : ' · new' }}</p>
        <table v-if="preview.totals.length" class="entry-table" aria-label="Totals">
          <thead><tr><th scope="col">Currency</th><th class="num" scope="col">In</th><th class="num" scope="col">Out</th><th class="num" scope="col">Net</th></tr></thead>
          <tbody><tr v-for="t in preview.totals" :key="t.currency"><td>{{ t.currency }}</td><td class="num">{{ decimal(t.inflows) }}</td><td class="num">{{ decimal(t.outflows) }}</td><td class="num">{{ decimal(t.net) }}</td></tr></tbody>
        </table>
        <table v-if="preview.sample.length" class="entry-table" aria-label="Sample">
          <thead><tr><th scope="col">Date</th><th scope="col">Text</th><th class="num" scope="col">Amount</th><th scope="col"><span class="sr">Duplicate</span></th></tr></thead>
          <tbody>
            <tr v-for="(row, i) in preview.sample" :key="i"><td class="mono muted">{{ row.date }}</td><td>{{ row.text }}</td>
              <td class="num">{{ decimal(row.amount) }} <span class="micro">{{ row.currency }}</span></td>
              <td class="muted">{{ row.duplicate ? 'Duplicate' : '' }}</td></tr>
          </tbody>
        </table>
        <table v-if="preview.months?.length" class="entry-table" aria-label="Months">
          <thead><tr><th scope="col">Month</th><th scope="col">Coverage</th><th class="num" scope="col">Result</th><th class="num" scope="col">Equity</th><th class="num" scope="col">Diff</th></tr></thead>
          <tbody>
            <tr v-for="m in preview.months" :key="m.month"><td class="mono">{{ m.month }}</td><td class="muted">{{ m.coverage }}</td>
              <td class="num">{{ fmt(m.result) }}</td><td class="num">{{ fmt(m.equity) }}</td><td class="num" :class="{ danger: Number(m.difference) !== 0 }">{{ fmt(m.difference) }}</td></tr>
          </tbody>
        </table>
        <ul v-if="preview.warnings.length" class="warn-list">
          <li v-for="(w, i) in preview.warnings.slice(0, 8)" :key="i">{{ w.line ? 'Line ' + w.line + ' · ' : '' }}{{ w.message }}</li>
        </ul>
        <div class="actions">
          <EntryNote tone="error" :text="error" />
          <button type="button" class="ghost" @click="step = 1">Back</button>
          <button type="button" class="primary" :disabled="busy || (!newRows && !preview.alreadyImported)" @click="commit">Approve</button>
        </div>
      </div>

      <div v-else-if="step === 3 && result" class="rows">
        <dl class="figures">
          <div><dt>Added</dt><dd>{{ fmt(inserted) }}</dd></div>
          <div><dt>Duplicates</dt><dd>{{ fmt(result.duplicates) }}</dd></div>
        </dl>
        <div class="actions">
          <EntryNote tone="ok" :text="inserted ? 'Imported' : 'No change'" />
          <NuxtLink to="/entry/close" class="ghost">Close</NuxtLink>
          <button type="button" class="primary" @click="restart">Next file</button>
        </div>
      </div>
    </section>
  </main>
</template>
