<script setup lang="ts">
import type { NamedInspectResponse } from '#shared/types/imports'
import type { EntryAccount } from '#shared/types/write'

/** Mapping step of a named import: which Watchfloor account each source account, portfolio or currency goes into. */
const props = defineProps<{ inspected: NamedInspectResponse; accounts: EntryAccount[] }>()
const mapping = defineModel<Record<string, string>>('mapping', { required: true })
const linkTransfers = defineModel<boolean>('linkTransfers', { required: true })
const reconstruct = defineModel<boolean>('reconstruct', { required: true })
/** Wise and PayPal: the owner's names, comma-separated; a transfer to or from one of them is between own accounts. */
const ownNames = defineModel<string>('ownNames', { default: '' })
const emit = defineEmits<{ newAccount: [key: string] }>()

const range = (from: string | null, to: string | null) => from && to ? (from === to ? from : `${from} – ${to}`) : '—'
function choose(key: string, value: string) {
  if (value === '+new') {
    emit('newAccount', key)
    return
  }
  mapping.value = { ...mapping.value, [key]: value }
}
const mapped = computed(() => props.inspected.sources.filter(s => mapping.value[s.key]).length)
</script>

<template>
  <div class="rows">
    <div class="entry-line">
      <h2>{{ inspected.label }}</h2>
      <span class="micro mono">{{ fmt(inspected.rows) }} rows · {{ inspected.files.length }} {{ inspected.files.length === 1 ? 'file' : 'files' }}</span>
    </div>
    <table class="entry-table source-map" aria-label="Source accounts">
      <thead>
        <tr><th scope="col">In the file</th><th scope="col">Currency</th><th class="num" scope="col">Rows</th><th scope="col">Dates</th><th scope="col">Goes into your account</th></tr>
      </thead>
      <tbody>
        <tr v-for="s in inspected.sources" :key="s.key">
          <td>{{ s.label }}<span v-if="s.accountType && s.accountType !== 'unknown'" class="micro"> · {{ s.accountType }}</span></td>
          <td class="muted mono">{{ s.currencies.join(' ') }}</td>
          <td class="num">{{ fmt(s.rows) }}<span class="phone-only"> rows</span></td>
          <td class="muted mono">{{ range(s.from, s.to) }}</td>
          <td>
            <div class="field-control">
              <select :aria-label="'Account for ' + s.label" :value="mapping[s.key] ?? ''" @change="choose(s.key, ($event.target as HTMLSelectElement).value)">
                <option value="">Leave out</option>
                <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
                <option value="+new">New account…</option>
              </select>
              <span v-if="s.rememberedAccountId && mapping[s.key] === s.rememberedAccountId" class="micro">as last time</span>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    <div class="fields">
      <EntryField v-if="inspected.ownNames" label="Your names" for="i-names">
        <input id="i-names" v-model="ownNames" maxlength="600" autocomplete="off" placeholder="—"><span class="micro">Transfers to these names are your own</span>
      </EntryField>
      <EntryField label="Own transfers" for="i-link">
        <label class="check-line"><input id="i-link" v-model="linkTransfers" type="checkbox"><span class="micro">Pair the two sides of a transfer between your own accounts, so it is neither income nor spending</span></label>
      </EntryField>
      <EntryField label="Month ends" for="i-rebuild">
        <label class="check-line"><input id="i-rebuild" v-model="reconstruct" type="checkbox"><span class="micro">Work out the balance at each month end from the transactions and one known balance</span></label>
      </EntryField>
    </div>
    <p class="micro">{{ mapped }} of {{ inspected.sources.length }} matched. What you leave out is not imported.</p>
  </div>
</template>
