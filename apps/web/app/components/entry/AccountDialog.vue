<script setup lang="ts">
import {
  LIQUIDITY_TIERS, REPORTING_CLASSES, type CreatedResponse, type EntryAccount, type EntryContext, type LiquidityTier, type ReportingClass,
} from '#shared/types/write'

/** Create or edit an account. Holder, institution and (for a company account) the company can be added inline. */
const props = defineProps<{ context: EntryContext }>()
const emit = defineEmits<{ saved: [id: string] }>()

const CLASS_LABEL: Record<ReportingClass, string> = {
  cash: 'Cash', broker: 'Brokerage', company: 'Company', p2p: 'P2P', physical: 'Physical', crypto: 'Crypto', liability: 'Loan',
}
const DEFAULTS: Record<ReportingClass, { tier: string, fresh: number, type: string }> = {
  cash: { tier: 'immediate', fresh: 45, type: 'current' }, broker: { tier: 'days', fresh: 7, type: 'isk' },
  company: { tier: 'illiquid', fresh: 62, type: 'company_equity' }, p2p: { tier: 'months', fresh: 45, type: 'p2p_loan_book' },
  physical: { tier: 'months', fresh: 366, type: 'physical_register' }, crypto: { tier: 'days', fresh: 7, type: 'crypto_wallet' },
  liability: { tier: 'n/a', fresh: 45, type: 'loan' },
}
/** Account types per category, in plain words; the stored value is the id. */
const TYPES: Record<ReportingClass, string[]> = {
  cash: ['current', 'savings', 'multi_currency'], broker: ['isk', 'endowment_insurance', 'brokerage', 'pension'], company: ['company_equity'],
  p2p: ['p2p_loan_book'], physical: ['physical_register'], crypto: ['crypto_wallet', 'crypto_exchange'], liability: ['loan', 'mortgage', 'student_loan'],
}
const TYPE_LABEL: Record<string, string> = {
  current: 'Current account', savings: 'Savings account', multi_currency: 'Multi-currency account', isk: 'ISK (investment savings account)',
  endowment_insurance: 'KF (endowment insurance)', brokerage: 'Brokerage account', pension: 'Pension', company_equity: 'Company shares',
  p2p_loan_book: 'P2P loans', physical_register: 'Physical assets', crypto_wallet: 'Crypto wallet', crypto_exchange: 'Crypto exchange',
  loan: 'Loan', mortgage: 'Mortgage', student_loan: 'Student loan',
}
const typeLabel = (type: string) => TYPE_LABEL[type] ?? type.replaceAll('_', ' ')
const TIER_LABEL: Record<LiquidityTier, string> = {
  'immediate': 'Right away', 'days': 'Within days', 'months': 'Within months', 'illiquid': 'Hard to sell', 'n/a': 'Not applicable',
}

const dialog = ref<HTMLDialogElement | null>(null)
const editing = ref<EntryAccount | null>(null)
const busy = ref(false)
const note = ref<{ tone: 'ok' | 'error', text: string } | null>(null)
const invalid = ref<string | undefined>()
const form = reactive({
  name: '', holderId: '', newHolder: '', newHolderKind: 'person' as 'person' | 'company', institution: '', reportingClass: 'cash' as ReportingClass,
  type: 'current', currencies: instanceCurrency(), mode: 'total' as 'total' | 'components', liquidityTier: 'immediate', freshnessDays: 45,
  openedOn: '', maturityDate: '', closedOn: '',
  // Cash accounts: never pays for anything, so cash flow does not wait for its statements (D-0032).
  savingsOnly: false,
  // Company accounts: the company whose shares the account holds ('' none, 'new' a new one) and the holder's share of it.
  companyId: '', newCompany: '', share: '100' as string | number,
})
// A type stored by an import or an older version stays selectable next to the category's own types.
const typeOptions = computed(() => {
  const list = TYPES[form.reportingClass]
  return !form.type || list.includes(form.type) ? list : [form.type, ...list]
})
const companies = computed(() => props.context.entities.filter(e => e.kind === 'company' && e.id !== form.holderId))
const knownShare = (holderId: string, companyId: string) =>
  props.context.ownership.find(o => o.holderId === holderId && o.companyId === companyId)?.percent ?? '100'

function open(account: EntryAccount | null = null) {
  editing.value = account
  note.value = null
  invalid.value = undefined
  const person = props.context.entities.find(e => e.kind === 'person')
  Object.assign(form, account
    ? { name: account.name, holderId: account.holderId, institution: account.institution, reportingClass: account.reportingClass, type: account.type,
        currencies: account.pockets.map(p => p.currency).join(', '), mode: account.mode, liquidityTier: account.liquidityTier,
        freshnessDays: account.freshnessDays, openedOn: account.openedOn, maturityDate: account.maturityDate ?? '', closedOn: account.closedOn ?? '',
        companyId: account.companyId ?? '', savingsOnly: account.savingsOnly }
    : { name: '', holderId: person?.id ?? 'new', institution: '', reportingClass: 'cash', type: 'current', currencies: props.context.baseCurrency,
        mode: 'total', liquidityTier: 'immediate', freshnessDays: 45, openedOn: new Date().toISOString().slice(0, 10), maturityDate: '', closedOn: '',
        companyId: '', savingsOnly: false },
    { newHolder: '', newHolderKind: 'person', newCompany: '' })
  form.share = knownShare(form.holderId, form.companyId)
  dialog.value?.showModal()
  // Start in the first field, not on the dismiss button.
  nextTick(() => dialog.value?.querySelector<HTMLInputElement>('#acc-name')?.focus())
}
defineExpose({ open })

// The share belongs to the holder and the company: show the stored one when either changes.
watch(() => [form.holderId, form.companyId], ([holderId, companyId]) => {
  if (companyId && companyId === holderId) form.companyId = ''
  else form.share = knownShare(holderId!, companyId!)
})

watch(() => form.reportingClass, (cls, before) => {
  if (editing.value || cls === before) return
  const d = DEFAULTS[cls]
  Object.assign(form, { liquidityTier: d.tier, freshnessDays: d.fresh, type: d.type, mode: cls === 'crypto' ? 'components' : 'total' })
})

function fail(message: string, field?: string) {
  note.value = { tone: 'error', text: message }
  invalid.value = field
  busy.value = false
}

async function save() {
  busy.value = true
  note.value = null
  invalid.value = undefined
  let holderId = form.holderId
  if (holderId === 'new') {
    if (!form.newHolder.trim()) return fail('Enter the owner\'s name', 'holderId')
    const created = await send<CreatedResponse>('POST', '/api/entities', { name: form.newHolder, kind: form.newHolderKind })
    if (!created.ok) return fail(created.error.message, 'holderId')
    holderId = created.data.id
  }
  let companyId = form.reportingClass === 'company' && form.companyId ? form.companyId : null
  if (companyId === 'new') {
    if (!form.newCompany.trim()) return fail('Enter the company\'s name', 'companyId')
    const created = await send<CreatedResponse>('POST', '/api/entities', { name: form.newCompany, kind: 'company' })
    if (!created.ok) return fail(created.error.message, 'companyId')
    companyId = created.data.id
  }
  const known = props.context.institutions.find(i => i.name.toLowerCase() === form.institution.trim().toLowerCase())
  const body: Record<string, unknown> = {
    name: form.name, type: form.type, holderId, reportingClass: form.reportingClass, liquidityTier: form.liquidityTier,
    freshnessDays: Number(form.freshnessDays), openedOn: form.openedOn, mode: form.mode,
    maturityDate: form.maturityDate || null, companyId, savingsOnly: form.reportingClass === 'cash' && form.savingsOnly,
    ...(known ? { institutionId: known.id } : { institutionName: form.institution }),
  }
  const result = editing.value
    ? await send<CreatedResponse>('PATCH', `/api/accounts/${editing.value.id}`, body)
    : await send<CreatedResponse>('POST', '/api/accounts', { ...body, currencies: form.currencies.split(/[\s,]+/).filter(Boolean) })
  if (!result.ok) return fail(result.error.message, result.error.field)
  if (editing.value) {
    const have = new Set(editing.value.pockets.map(p => p.currency))
    for (const currency of form.currencies.toUpperCase().split(/[\s,]+/).filter(c => c && !have.has(c))) {
      const pocket = await send('POST', `/api/accounts/${editing.value.id}/pockets`, { currency })
      if (!pocket.ok) return fail(pocket.error.message, 'currencies')
    }
  }
  if (companyId && Number(form.share) !== Number(knownShare(holderId, companyId))) {
    const share = await send('PUT', `/api/entities/${companyId}/ownership`, { holderId, percent: String(form.share) })
    if (!share.ok) return fail(share.error.message, 'percent')
  }
  busy.value = false
  dialog.value?.close()
  emit('saved', result.data.id)
}

async function closeAccount() {
  if (!editing.value) return
  busy.value = true
  const result = editing.value.closedOn
    ? await send('POST', `/api/accounts/${editing.value.id}/reopen`, {})
    : await send('POST', `/api/accounts/${editing.value.id}/close`, form.closedOn ? { closedOn: form.closedOn } : {})
  if (!result.ok) return fail(result.error.message, 'closedOn')
  busy.value = false
  dialog.value?.close()
  emit('saved', editing.value.id)
}
const bad = (field: string) => invalid.value === field
</script>

<template>
  <dialog ref="dialog" aria-labelledby="account-dialog-title">
    <form method="dialog" class="dialog-head">
      <h2 id="account-dialog-title">{{ editing ? editing.name : 'New account' }}</h2>
      <button class="dismiss" aria-label="Close dialog">×</button>
    </form>
    <form @submit.prevent="save">
      <div class="fields">
        <EntryField label="Name" for="acc-name" :invalid="bad('name')">
          <input id="acc-name" v-model="form.name" required maxlength="120" autocomplete="off" placeholder="e.g. Savings account">
        </EntryField>
        <EntryField label="Category" for="acc-class" :invalid="bad('reportingClass')" hint="Where the account is grouped on Overview and Accounts">
          <select id="acc-class" v-model="form.reportingClass">
            <option v-for="cls in REPORTING_CLASSES" :key="cls" :value="cls">{{ CLASS_LABEL[cls] }}</option>
          </select>
        </EntryField>
        <EntryField v-if="typeOptions.length > 1" label="Account type" for="acc-type" :invalid="bad('type')"
          :hint="form.reportingClass === 'broker' ? 'ISK and KF also get a yearly tax estimate' : undefined">
          <select id="acc-type" v-model="form.type">
            <option v-for="t in typeOptions" :key="t" :value="t">{{ typeLabel(t) }}</option>
          </select>
        </EntryField>
        <EntryField label="Owner" for="acc-holder" :invalid="bad('holderId')">
          <select id="acc-holder" v-model="form.holderId">
            <option v-for="e in context.entities" :key="e.id" :value="e.id">{{ e.name }}</option>
            <option value="new">New owner…</option>
          </select>
          <template v-if="form.holderId === 'new'">
            <input v-model="form.newHolder" placeholder="Name" aria-label="Owner name" maxlength="120">
            <div class="choice" role="group" aria-label="Owner is a">
              <button type="button" :aria-pressed="form.newHolderKind === 'person'" @click="form.newHolderKind = 'person'">Person</button>
              <button type="button" :aria-pressed="form.newHolderKind === 'company'" @click="form.newHolderKind = 'company'">Company</button>
            </div>
          </template>
        </EntryField>
        <template v-if="form.reportingClass === 'company'">
          <EntryField label="Company" for="acc-company" :invalid="bad('companyId')" hint="The company whose shares this account holds">
            <select id="acc-company" v-model="form.companyId">
              <option value="">None</option>
              <option v-for="e in companies" :key="e.id" :value="e.id">{{ e.name }}</option>
              <option value="new">New company…</option>
            </select>
            <input v-if="form.companyId === 'new'" v-model="form.newCompany" placeholder="Name" aria-label="Company name" maxlength="120">
          </EntryField>
          <EntryField v-if="form.companyId" label="Owned share" for="acc-share" :invalid="bad('percent')" hint="The owner's share of the company">
            <input id="acc-share" v-model="form.share" type="number" inputmode="decimal" min="0.0001" max="100" step="any" required class="amount short"><span class="micro">%</span>
          </EntryField>
        </template>
        <EntryField label="Bank or provider" for="acc-inst" :invalid="bad('institutionId')">
          <input id="acc-inst" v-model="form.institution" list="acc-institutions" required maxlength="120" autocomplete="off" placeholder="e.g. Example Bank">
          <datalist id="acc-institutions"><option v-for="i in context.institutions" :key="i.id" :value="i.name" /></datalist>
        </EntryField>
        <EntryField label="Currency" for="acc-cur" :invalid="bad('currencies')" hint="Several currencies: separate with commas, main one first">
          <input id="acc-cur" v-model="form.currencies" :placeholder="instanceCurrency() + ', ' + (instanceCurrency() === 'EUR' ? 'USD' : 'EUR')" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
        </EntryField>
        <EntryField label="Value entry" :invalid="bad('mode')"
          :hint="form.mode === 'total' ? 'You enter one total for the account' : 'You enter each currency balance and each holding'">
          <div class="choice" role="group" aria-label="How the value is entered">
            <button type="button" :aria-pressed="form.mode === 'total'" @click="form.mode = 'total'">One total</button>
            <button type="button" :aria-pressed="form.mode === 'components'" @click="form.mode = 'components'">Per holding</button>
          </div>
        </EntryField>
        <EntryField v-if="form.reportingClass === 'cash'" label="Payments" :invalid="bad('savingsOnly')"
          :hint="form.savingsOnly ? 'Never pays for anything: Cash flow does not wait for its statements'
            : 'Cash flow waits for its statements to count a month as complete'">
          <div class="choice" role="group" aria-label="What the account is used for">
            <button type="button" :aria-pressed="!form.savingsOnly" @click="form.savingsOnly = false">Used for payments</button>
            <button type="button" :aria-pressed="form.savingsOnly" @click="form.savingsOnly = true">Savings only</button>
          </div>
        </EntryField>
        <EntryField label="Opened" for="acc-open" :invalid="bad('openedOn')" hint="The account counts as zero before this date">
          <input id="acc-open" v-model="form.openedOn" type="date" required>
        </EntryField>
        <EntryField v-if="form.reportingClass === 'liability' || form.maturityDate" label="Matures" for="acc-mat" :invalid="bad('maturityDate')"
          hint="When the loan or term ends, if it has an end date">
          <input id="acc-mat" v-model="form.maturityDate" type="date">
        </EntryField>
        <details class="more" :open="bad('liquidityTier') || bad('freshnessDays')">
          <summary>More settings</summary>
          <EntryField label="Time to cash" for="acc-tier" :invalid="bad('liquidityTier')" hint="How fast it can be turned into money">
            <select id="acc-tier" v-model="form.liquidityTier"><option v-for="t in LIQUIDITY_TIERS" :key="t" :value="t">{{ TIER_LABEL[t] }}</option></select>
          </EntryField>
          <EntryField label="Stale after" for="acc-fresh" :invalid="bad('freshnessDays')" hint="Flagged as stale when the latest value is older">
            <input id="acc-fresh" v-model.number="form.freshnessDays" type="number" inputmode="numeric" min="0" max="3660" class="amount short"><span class="micro">days</span>
          </EntryField>
        </details>
        <EntryField v-if="editing" :label="editing.closedOn ? 'Closed on' : 'Close account'" for="acc-closed" :invalid="bad('closedOn')"
          :hint="editing.closedOn ? undefined : 'History is kept. Leave the date empty to close it today.'">
          <input id="acc-closed" v-model="form.closedOn" type="date" :disabled="!!editing.closedOn">
          <button type="button" class="ghost" :class="{ danger: !editing.closedOn }" :disabled="busy" @click="closeAccount">
            {{ editing.closedOn ? 'Reopen account' : 'Close account' }}
          </button>
        </EntryField>
      </div>
      <div class="actions">
        <EntryNote :tone="note?.tone" :text="note?.text" />
        <button type="button" class="ghost" @click="dialog?.close()">Cancel</button>
        <button type="submit" class="primary" :disabled="busy" :aria-busy="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
      </div>
    </form>
  </dialog>
</template>
