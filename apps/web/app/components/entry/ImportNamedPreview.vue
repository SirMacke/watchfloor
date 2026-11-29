<script setup lang="ts">
import type { NamedImportPreview } from '#shared/types/imports'

/** Preview of a named import: per-account counts, paired transfers and the month-end balances worked out (with a known balance to enter where one is needed). */
defineProps<{ preview: NamedImportPreview; busy?: boolean }>()
const anchors = defineModel<Record<string, { date: string; amount: string }>>('anchors', { required: true })
const emit = defineEmits<{ recalculate: [] }>()

const SOURCE: Record<string, string> = { statement: 'from a statement', manual_override: 'entered by hand', import: 'from a file', api: 'automatic', psd2: 'bank connection', derived: 'worked out', entered: 'entered here' }
function anchor(key: string) {
  anchors.value[key] ??= { date: '', amount: '' }
  return anchors.value[key]!
}
</script>

<template>
  <div class="rows">
    <table class="entry-table" aria-label="Accounts">
      <thead><tr><th scope="col">Account</th><th scope="col">From</th><th class="num" scope="col">Transactions</th><th class="num" scope="col">Balances</th></tr></thead>
      <tbody>
        <tr v-for="a in preview.accounts" :key="a.accountId"><td>{{ a.account }}</td><td class="muted">{{ a.sources.join(', ') }}</td>
          <td class="num">{{ fmt(a.movements) }}</td><td class="num">{{ fmt(a.observations) }}</td></tr>
        <tr v-for="s in preview.skippedSources" :key="s" class="closed"><td>Left out</td><td class="muted">{{ s }}</td><td /><td /></tr>
      </tbody>
    </table>

    <template v-if="preview.links.length">
      <h2>Transfers between your own accounts</h2>
      <div class="table-scroll"><table class="entry-table" aria-label="Transfers">
        <thead><tr><th scope="col">Date</th><th scope="col">Account</th><th class="num" scope="col">Amount</th><th scope="col">Other side</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in preview.links" :key="i"><td class="mono muted">{{ l.date }}</td><td>{{ l.account }}</td>
            <td class="num">{{ decimal(l.amount) }} <span class="micro">{{ l.currency }}</span></td>
            <td>{{ l.other.account }} <span class="micro mono">{{ l.other.date }}{{ l.other.stored ? ' · already imported' : '' }}</span></td></tr>
        </tbody>
      </table></div>
    </template>

    <template v-if="preview.reconstruction.length">
      <h2>Balances at each month end</h2>
      <div class="table-scroll"><table class="entry-table" aria-label="Month-end balances worked out from the transactions">
        <thead><tr><th scope="col">Account</th><th scope="col">Known balance</th><th scope="col">Months worked out</th><th scope="col">Left as is</th></tr></thead>
        <tbody>
          <tr v-for="r in preview.reconstruction" :key="r.key">
            <td>{{ r.account }} <span class="micro">{{ r.currency }}</span></td>
            <td>
              <span v-if="r.anchor" class="mono">{{ decimal(r.anchor.amount) }} <span class="micro">{{ r.anchor.date }} · {{ SOURCE[r.anchor.source] ?? r.anchor.source }}</span></span>
              <div v-else-if="r.reason?.startsWith('No balance')" class="field-control">
                <input v-model="anchor(r.key).date" type="date" :aria-label="'Balance date for ' + r.account">
                <input v-model="anchor(r.key).amount" class="amount short" inputmode="decimal" placeholder="0" :aria-label="'Balance for ' + r.account">
              </div>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="r.months.length" class="mono">{{ r.months.length }} · {{ r.months[0]!.month }}{{ r.months.length > 1 ? ' – ' + r.months.at(-1)!.month : '' }}</span>
              <span v-else class="muted">{{ r.reason }}</span>
            </td>
            <td class="muted">{{ r.kept.length ? r.kept.length + (r.kept.length === 1 ? ' month already has a value' : ' months already have a value') : '' }}</td>
          </tr>
        </tbody>
      </table></div>
      <div class="actions">
        <span class="micro">A balance worked out here never replaces one you entered or one from a statement.</span>
        <button v-if="preview.reconstruction.some(r => !r.anchor && r.reason?.startsWith('No balance'))" type="button" class="secondary" :disabled="busy" @click="emit('recalculate')">Recalculate</button>
      </div>
    </template>
    <ul v-if="preview.notes.length" class="warn-list"><li v-for="n in preview.notes" :key="n">{{ n }}</li></ul>
  </div>
</template>
