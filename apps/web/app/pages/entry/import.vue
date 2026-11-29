<script setup lang="ts">
import type { NamedImportPreview, NamedImportResult, NamedInspectResponse, ReparseResponse } from '#shared/types/imports'
import type { CsvMapping, EntryContext, ImportParser, ImportPreview, ImportResult, InspectResponse } from '#shared/types/write'

useHead({ title: 'Import file · Data' })
const { data, refresh } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)

const STEPS = ['Choose file', 'Match accounts', 'Preview', 'Done'] as const
const step = ref(0)
const busy = ref(false)
/** What the busy button is doing, so its label can say so. */
const doing = ref<'read' | 'preview' | 'commit' | null>(null)
const error = ref<string | null>(null)
const over = ref(false)
const fileName = ref('')
const content = ref('')
const parser = ref<ImportParser>('csv')
const inspected = ref<InspectResponse | null>(null)
const preview = ref<ImportPreview | null>(null)
const result = ref<ImportResult | null>(null)

// Named formats (the importer registry, listed in `context.importFormats`): files are sniffed first; a match skips the column mapper.
const formatNames = computed(() => [...new Set(context.value.importFormats.map(format => format.institution))].join(', '))
/** How to get the file out of each provider: the guides of docs/importers, for the formats this build reads. */
const guides = computed(() => [...new Set(context.value.importFormats.map(format => format.institution))]
  .flatMap((name) => { const found = guideFor(name); return found ? [{ name, to: '/help/import/' + found.slug }] : [] }))
const mode = ref<'generic' | 'named'>('generic')
const files = ref<{ fileName: string; content: string }[]>([])
const inspectedNamed = ref<NamedInspectResponse | null>(null)
/** `ownNames`: the owner's names, comma-separated (Wise, PayPal); null when the format does not use them. */
const named = reactive({ format: '', mapping: {} as Record<string, string>, linkTransfers: true, reconstruct: true, ownNames: null as string | null })
const anchors = ref<Record<string, { date: string; amount: string }>>({})
const namedPreview = ref<NamedImportPreview | null>(null)
const namedResult = ref<NamedImportResult | null>(null)
/** Set when re-parsing an archived import: requests carry `archiveId` instead of the file. */
const archived = ref<{ id: string; parser: 'csv' | 'sie4' | 'named'; options: unknown } | null>(null)
const dialog = ref<{ open: () => void } | null>(null)
const pendingKey = ref<string | null>(null)

const accounts = computed(() => context.value.accounts.filter(a => !a.closedOn))
const csv = reactive({ accountId: '', encoding: 'utf-8', detected: '', dateFormat: '', numberFormat: 'auto', rowOrder: 'oldest-first',
  sign: 'inflow-positive', split: false,
  mapping: { date: '', amount: '', debit: '', credit: '', description: '', counterparty: '', currency: '', balance: '' } as Required<CsvMapping> })
const sie = reactive({ companyId: '', accountId: '', holderId: context.value.entities.find(e => e.kind === 'person')?.id ?? '',
  conditional: false, coveredThrough: '' })
const companies = computed(() => context.value.entities.filter(e => e.kind === 'company'))
const people = computed(() => context.value.entities.filter(e => e.kind === 'person'))
const MAP_FIELDS: { key: keyof CsvMapping; label: string; optional?: boolean; hint?: string }[] = [
  { key: 'date', label: 'Date' }, { key: 'description', label: 'Description', optional: true },
  { key: 'counterparty', label: 'Counterparty', optional: true, hint: 'Who paid or was paid' },
  { key: 'currency', label: 'Currency', optional: true, hint: 'Leave empty to use the account currency' },
  { key: 'balance', label: 'Balance', optional: true, hint: 'Balance after each row, if the file has it' },
]
const ENCODINGS: Record<string, string> = { 'utf-8': 'UTF-8', 'cp1252': 'Windows-1252', 'latin1': 'Latin-1' }

/** Guess a column by common header names (English and Swedish exports). */
function guess(columns: string[], ...names: string[]) {
  const lower = columns.map(c => c.toLowerCase().trim())
  const exact = names.map(n => lower.indexOf(n)).find(i => i >= 0)
  if (exact !== undefined) return columns[exact]!
  return columns.find(c => names.some(n => n.length > 4 && c.toLowerCase().includes(n))) ?? ''
}

async function pick(list: FileList | File[] | null | undefined) {
  const chosen = [...(list ?? [])]
  const file = chosen[0]
  if (!file) return
  error.value = null
  busy.value = true
  doing.value = 'read'
  archived.value = null
  mode.value = 'generic'
  fileName.value = chosen.length > 1 ? `${chosen.length} files` : file.name
  content.value = await fileToBase64(file)
  parser.value = /\.(se|si|sie)$/i.test(file.name) ? 'sie4' : 'csv'
  inspected.value = null
  if (parser.value === 'csv') {
    files.value = await Promise.all(chosen.map(async f => ({ fileName: f.name, content: await fileToBase64(f) })))
    const sniff = await send<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files: files.value })
    if (!sniff.ok) { error.value = sniff.error.message; busy.value = false; return }
    if (sniff.data.format) {
      inspectedNamed.value = sniff.data
      mode.value = 'named'
      Object.assign(named, { format: sniff.data.format, linkTransfers: true, reconstruct: true, ownNames: sniff.data.ownNames?.join(', ') ?? null,
        mapping: Object.fromEntries(sniff.data.sources.map(s => [s.key, s.rememberedAccountId ?? s.suggestedAccountId ?? ''])) })
      anchors.value = {}
      busy.value = false
      step.value = 1
      return
    }
    if (chosen.length > 1) { error.value = 'Choose one CSV file, or several files of one recognised format'; busy.value = false; return }
  }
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
    // The sample was read with this encoding; preview and commit use the same one.
    csv.encoding = csv.detected = r.data.encoding
    // Never guess the account: a statement in the wrong account is hard to spot afterwards.
    csv.accountId = ''
  }
  busy.value = false
  step.value = 1
}
function onDrop(event: DragEvent) {
  over.value = false
  pick(event.dataTransfer?.files)
}

const namedRequest = computed(() => {
  const options = {
    format: named.format, linkTransfers: named.linkTransfers, reconstruct: named.reconstruct,
    mapping: Object.fromEntries(Object.entries(named.mapping).filter(([, id]) => id)),
    anchors: Object.entries(anchors.value).filter(([, a]) => a.date && a.amount.trim()).map(([key, a]) => ({ key, date: a.date, amount: a.amount.trim() })),
    ...(named.ownNames === null ? {} : { ownNames: named.ownNames.split(',').map(n => n.trim()).filter(Boolean) }),
  }
  return archived.value ? { archiveId: archived.value.id, named: options } : { files: files.value, named: options }
})
async function runNamedPreview() {
  busy.value = true
  doing.value = 'preview'
  error.value = null
  const r = await send<NamedImportPreview>('POST', '/api/imports/named/preview', namedRequest.value)
  busy.value = false
  if (!r.ok) { error.value = r.error.message; return }
  namedPreview.value = r.data
  step.value = 2
}
async function commitNamed() {
  if (!namedPreview.value) return
  busy.value = true
  doing.value = 'commit'
  error.value = null
  const r = await send<NamedImportResult>('POST', '/api/imports/named', { ...namedRequest.value, token: namedPreview.value.token })
  busy.value = false
  if (!r.ok) { error.value = r.error.message; return }
  namedResult.value = r.data
  step.value = 3
  refreshNuxtData('import-archive')
}
function newAccount(key: string) {
  pendingKey.value = key
  dialog.value?.open()
}
async function onAccountSaved(id: string) {
  await refresh()
  if (pendingKey.value === CSV_ACCOUNT) csv.accountId = id
  else if (pendingKey.value) named.mapping = { ...named.mapping, [pendingKey.value]: id }
  pendingKey.value = null
}
/** Marks the account dialog as opened from the CSV mapper rather than from a named source. */
const CSV_ACCOUNT = ' csv-account'
function chooseCsvAccount(value: string) {
  if (value === '+new') {
    csv.accountId = ''
    newAccount(CSV_ACCOUNT)
  } else csv.accountId = value
}
async function reparse(id: string) {
  busy.value = true
  doing.value = 'read'
  error.value = null
  const r = await send<ReparseResponse>('POST', '/api/imports/archive/reparse', { importId: id })
  busy.value = false
  if (!r.ok) { error.value = r.error.message; return }
  archived.value = { id, parser: r.data.parser, options: r.data.options }
  fileName.value = r.data.fileNames.join(', ')
  if (r.data.parser === 'named') {
    const o = r.data.options as { format: string; mapping: Record<string, string | null>; linkTransfers?: boolean; reconstruct?: boolean; ownNames?: string[] }
    mode.value = 'named'
    Object.assign(named, { format: o.format, linkTransfers: o.linkTransfers ?? true, reconstruct: o.reconstruct ?? true, ownNames: o.ownNames?.join(', ') ?? null,
      mapping: Object.fromEntries(Object.entries(o.mapping).map(([k, v]) => [k, v ?? ''])) })
    namedPreview.value = r.data.preview as NamedImportPreview
  } else {
    mode.value = 'generic'
    parser.value = r.data.parser
    preview.value = r.data.preview as ImportPreview
  }
  step.value = 2
}

const request = computed(() => {
  if (archived.value && archived.value.parser !== 'named') {
    return { archiveId: archived.value.id, parser: archived.value.parser, [archived.value.parser === 'csv' ? 'csv' : 'sie']: archived.value.options }
  }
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
  doing.value = 'preview'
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
  doing.value = 'commit'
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
  files.value = []
  inspectedNamed.value = null
  namedPreview.value = null
  namedResult.value = null
  archived.value = null
  mode.value = 'generic'
  error.value = null
  step.value = 0
}
const namedNew = computed(() => namedPreview.value
  ? Math.max(0, namedPreview.value.counts.movements + namedPreview.value.counts.observations - namedPreview.value.duplicates.existing) + namedPreview.value.reconstructed
  : 0)
const newRows = computed(() => {
  if (!preview.value) return 0
  const c = preview.value.counts
  return Math.max(0, c.movements + c.observations + c.statementLines + c.contributions - preview.value.duplicates.existing)
})
const inserted = computed(() => result.value ? Object.values(result.value.inserted).reduce((a, b) => a + b, 0) + result.value.updated.statementLines : 0)
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Import file" help="Download a file of transactions or balances from your bank, broker or bookkeeping and drop it here. You see what it contains before anything is saved." />
    <section class="tile entry-panel" aria-label="Import">
      <div class="entry-line steps-line">
        <ol class="steps">
          <li v-for="(label, i) in STEPS" :key="label" :class="{ done: i < step }" :aria-current="i === step ? 'step' : undefined">{{ label }}</li>
        </ol>
        <span class="micro mono">{{ fileName }}</span>
      </div>

      <template v-if="step === 0">
        <label class="drop" :class="{ over }" :aria-busy="busy" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop">
          <input type="file" multiple accept=".csv,.txt,.se,.si,.sie,.xlsx,.pdf" :disabled="busy" @change="pick(($event.target as HTMLInputElement).files)">
          <span v-if="busy" role="status"><b>Reading {{ fileName || 'the archived file' }}…</b></span>
          <span v-else><b>Drop a file here</b> or choose one</span>
          <span class="drop-formats">Recognised automatically: {{ formatNames }}. Any other CSV: you say which column is which. Company books: SIE4.</span>
        </label>
        <EntryNote tone="error" :text="error" />
        <p class="guide-links">
          <span>How to get the file from</span>
          <NuxtLink v-for="item in guides" :key="item.name" :to="item.to">{{ item.name }}</NuxtLink>
          <NuxtLink to="/help/import/generic-csv">another bank (CSV)</NuxtLink>
          <NuxtLink to="/help/import/sie4">bookkeeping (SIE4)</NuxtLink>
          <NuxtLink to="/help/import">All guides</NuxtLink>
        </p>
        <ImportArchive :busy="busy" @reparse="reparse" />
      </template>

      <form v-else-if="step === 1 && mode === 'named' && inspectedNamed" class="rows" @submit.prevent="runNamedPreview">
        <ImportMapping v-model:mapping="named.mapping" v-model:link-transfers="named.linkTransfers" v-model:reconstruct="named.reconstruct"
          :own-names="named.ownNames ?? ''" :inspected="inspectedNamed" @update:own-names="named.ownNames = $event" :accounts="accounts" @new-account="newAccount" />
        <div class="actions">
          <EntryNote tone="error" :text="error" />
          <button type="button" class="ghost" @click="restart">Back</button>
          <button type="submit" class="primary" :disabled="busy || !Object.values(named.mapping).some(Boolean)" :aria-busy="busy">{{ busy ? 'Reading…' : 'Preview' }}</button>
        </div>
      </form>

      <div v-else-if="step === 2 && mode === 'named' && namedPreview" class="rows">
        <dl class="figures">
          <div><dt>New</dt><dd>{{ fmt(namedNew) }}</dd></div>
          <div><dt>Duplicates</dt><dd>{{ fmt(namedPreview.duplicates.existing) }}</dd></div>
          <div><dt>Transfers</dt><dd>{{ fmt(namedPreview.links.length) }}</dd></div>
          <div><dt>Range</dt><dd class="mono" style="font-size: 17px">{{ namedPreview.dateRange ? namedPreview.dateRange.from + ' – ' + namedPreview.dateRange.to : '—' }}</dd></div>
        </dl>
        <p v-if="namedPreview.alreadyImported" class="note stale"><i class="lamp stale" />Imported before</p>
        <p v-if="archived" class="note">Read again from the saved original</p>
        <ImportNamedPreview v-model:anchors="anchors" :preview="namedPreview" :busy="busy" @recalculate="runNamedPreview" />
        <table v-if="namedPreview.totals.length" class="entry-table" aria-label="Totals">
          <thead><tr><th scope="col">Currency</th><th class="num" scope="col">In</th><th class="num" scope="col">Out</th><th class="num" scope="col">Net</th></tr></thead>
          <tbody><tr v-for="t in namedPreview.totals" :key="t.currency"><td>{{ t.currency }}</td><td class="num">{{ decimal(t.inflows) }}</td><td class="num">{{ decimal(t.outflows) }}</td><td class="num">{{ decimal(t.net) }}</td></tr></tbody>
        </table>
        <ul v-if="namedPreview.warnings.length" class="warn-list">
          <li v-for="(w, i) in namedPreview.warnings.slice(0, 8)" :key="i">{{ w.line ? 'Line ' + w.line + ' · ' : '' }}{{ w.message }}</li>
        </ul>
        <div class="actions">
          <EntryNote tone="error" :text="error" />
          <button type="button" class="ghost" @click="archived ? restart() : step = 1">Back</button>
          <button type="button" class="primary" :disabled="busy || (!namedNew && !namedPreview.links.length && !namedPreview.alreadyImported)"
            :aria-busy="doing === 'commit' && busy" @click="commitNamed">{{ doing === 'commit' && busy ? 'Importing…' : 'Approve' }}</button>
        </div>
      </div>

      <div v-else-if="step === 3 && mode === 'named' && namedResult" class="rows">
        <dl class="figures">
          <div><dt>Added</dt><dd>{{ fmt(namedResult.inserted.movements + namedResult.inserted.observations) }}</dd></div>
          <div><dt>Month ends worked out</dt><dd>{{ fmt(namedResult.reconstructed) }}</dd></div>
          <div><dt>Linked</dt><dd>{{ fmt(namedResult.linked) }}</dd></div>
          <div><dt>Duplicates</dt><dd>{{ fmt(namedResult.duplicates) }}</dd></div>
        </dl>
        <div class="actions">
          <EntryNote tone="ok" :text="namedResult.inserted.movements + namedResult.inserted.observations + namedResult.reconstructed + namedResult.linked ? 'Imported · the original file is kept encrypted' : 'No change'" />
          <NuxtLink to="/entry/close" class="ghost">Close month</NuxtLink>
          <button type="button" class="primary" @click="restart">Next file</button>
        </div>
      </div>

      <form v-else-if="step === 1" class="entry-split" @submit.prevent="runPreview">
        <div class="fields">
          <EntryField label="File type">
            <div class="choice" role="group" aria-label="File type">
              <button type="button" :aria-pressed="parser === 'csv'" @click="parser = 'csv'">CSV</button>
              <button type="button" :aria-pressed="parser === 'sie4'" @click="parser = 'sie4'">SIE4</button>
            </div>
          </EntryField>
          <template v-if="parser === 'csv'">
            <EntryField label="Account" for="i-account" hint="The account this statement belongs to">
              <select id="i-account" :value="csv.accountId" required @change="chooseCsvAccount(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>Choose account</option>
                <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
                <option value="+new">New account…</option>
              </select>
            </EntryField>
            <EntryField label="Amount" :hint="csv.split ? 'Money in and money out are in separate columns' : 'One column holds both money in and money out'">
              <div class="choice" role="group" aria-label="Amount columns">
                <button type="button" :aria-pressed="!csv.split" @click="csv.split = false">One column</button>
                <button type="button" :aria-pressed="csv.split" @click="csv.split = true">In and out</button>
              </div>
              <template v-if="!csv.split">
                <select v-model="csv.mapping.amount" aria-label="Amount column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
              </template>
              <template v-else>
                <select v-model="csv.mapping.credit" aria-label="Money in column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
                <select v-model="csv.mapping.debit" aria-label="Money out column" required><option v-for="c in inspected?.columns" :key="c" :value="c">{{ c }}</option></select>
              </template>
            </EntryField>
            <EntryField v-for="f in MAP_FIELDS" :key="f.key" :label="f.label" :for="'i-' + f.key" :hint="f.hint">
              <select :id="'i-' + f.key" v-model="csv.mapping[f.key]" :required="!f.optional">
                <option v-if="f.optional" value="">Not in the file</option>
                <option v-else value="" disabled>Choose column</option>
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
            <EntryField label="Company account" for="i-sie-account" hint="Receives the monthly book equity. Optional.">
              <select id="i-sie-account" v-model="sie.accountId">
                <option value="">None</option>
                <option v-for="a in accounts.filter(a => a.reportingClass === 'company')" :key="a.id" :value="a.id">{{ a.name }}</option>
              </select>
            </EntryField>
            <EntryField label="Owner" for="i-holder">
              <select id="i-holder" v-model="sie.holderId" required><option v-for="p in people" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </EntryField>
            <EntryField label="Contributions" for="i-cond" hint="Tick if shareholder contributions on account 2093 are conditional (repayable).">
              <label class="check-line"><input id="i-cond" v-model="sie.conditional" type="checkbox"><span class="micro">Conditional</span></label>
            </EntryField>
            <EntryField label="Books complete to" for="i-covered" hint="Last date the bookkeeping is finished. Later months count as preliminary.">
              <input id="i-covered" v-model="sie.coveredThrough" type="date">
            </EntryField>
          </template>
        </div>
        <div class="rows">
          <template v-if="parser === 'csv'">
            <div class="fields">
              <EntryField label="Text encoding" for="i-enc"
                :hint="csv.encoding === csv.detected ? 'Detected from the file' : 'Change it if å, ä, ö look wrong in the rows below'">
                <select id="i-enc" v-model="csv.encoding"><option v-for="(label, value) in ENCODINGS" :key="value" :value="value">{{ label }}</option></select>
              </EntryField>
              <EntryField label="Date format" for="i-df">
                <select id="i-df" v-model="csv.dateFormat"><option value="">Auto</option><option>YYYY-MM-DD</option><option>DD.MM.YYYY</option><option>DD/MM/YYYY</option><option>YYYYMMDD</option></select>
              </EntryField>
              <EntryField label="Number format" for="i-nf">
                <select id="i-nf" v-model="csv.numberFormat"><option value="auto">Auto</option><option value="swedish">1 234,56</option><option value="decimal-dot">1234.56</option></select>
              </EntryField>
              <EntryField label="Row order" for="i-order">
                <select id="i-order" v-model="csv.rowOrder"><option value="oldest-first">Oldest first</option><option value="newest-first">Newest first</option></select>
              </EntryField>
              <EntryField label="Positive amounts" for="i-sign" hint="What a number without a minus sign means">
                <select id="i-sign" v-model="csv.sign"><option value="inflow-positive">Money in</option><option value="outflow-positive">Money out</option></select>
              </EntryField>
            </div>
            <div v-if="inspected?.sample.length" class="table-scroll" tabindex="0" role="region" aria-label="First rows of the file">
              <table class="entry-table" aria-label="First rows">
                <thead><tr><th v-for="c in inspected.columns" :key="c" scope="col">{{ c }}</th></tr></thead>
                <tbody><tr v-for="(row, i) in inspected.sample.slice(0, 4)" :key="i"><td v-for="(cell, j) in row" :key="j" class="muted">{{ cell }}</td></tr></tbody>
              </table>
            </div>
          </template>
          <div class="actions">
            <EntryNote tone="error" :text="error" />
            <button type="button" class="ghost" @click="restart">Back</button>
            <button type="submit" class="primary" :disabled="busy" :aria-busy="busy">{{ busy ? 'Reading…' : 'Preview' }}</button>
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
          <button type="button" class="ghost" @click="archived ? restart() : step = 1">Back</button>
          <button type="button" class="primary" :disabled="busy || (!newRows && !preview.alreadyImported)" :aria-busy="busy" @click="commit">{{ busy ? 'Importing…' : 'Approve' }}</button>
        </div>
      </div>

      <div v-else-if="step === 3 && result" class="rows">
        <dl class="figures">
          <div><dt>Added</dt><dd>{{ fmt(inserted) }}</dd></div>
          <div><dt>Duplicates</dt><dd>{{ fmt(result.duplicates) }}</dd></div>
        </dl>
        <div class="actions">
          <EntryNote tone="ok" :text="inserted ? 'Imported' : 'No change'" />
          <NuxtLink to="/entry/close" class="ghost">Close month</NuxtLink>
          <button type="button" class="primary" @click="restart">Next file</button>
        </div>
      </div>
    </section>
    <AccountDialog ref="dialog" :context="context" @saved="onAccountSaved" />
  </main>
</template>
