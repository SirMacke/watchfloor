<script setup lang="ts">
import type { EntryContext, ValueResult } from '#shared/types/write'

useHead({ title: 'Enter value · Data' })
const { data } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)
const route = useRoute()

const open = computed(() => context.value.accounts.filter(a => !a.closedOn))
// `?account=` names the account by its slug; an id from an older link works too.
const asked = String(route.query.account ?? '')
const accountId = ref(open.value.find(a => a.slug === asked || a.id === asked)?.id ?? open.value[0]?.id ?? '')
const month = ref(String(route.query.month ?? previousMonth(context.value.currentMonth)))
const account = computed(() => context.value.accounts.find(a => a.id === accountId.value))
const date = ref('')
const balance = ref('')
const accrued = ref('')
const currency = ref('')
const pockets = ref<{ currency: string; amount: string }[]>([])
const holdings = ref<{ symbol: string; quantity: string; price: string; priceCurrency: string }[]>([])
const complete = ref(true)
const note = ref('')
const busy = ref(false)
const outcome = ref<{ tone: 'ok' | 'error' | 'stale', text: string } | null>(null)
const invalid = ref<string | undefined>()

function reset() {
  const a = account.value
  balance.value = ''
  accrued.value = ''
  currency.value = a?.pockets[0]?.currency ?? context.value.baseCurrency
  pockets.value = a?.mode === 'components' && a.reportingClass !== 'crypto' ? (a.pockets.length ? a.pockets : [{ currency: context.value.baseCurrency }])
    .map(p => ({ currency: p.currency, amount: '' })) : []
  holdings.value = a?.mode === 'components' && ['crypto', 'broker'].includes(a.reportingClass)
    ? [{ symbol: '', quantity: '', price: '', priceCurrency: context.value.baseCurrency }] : []
  outcome.value = null
}
watch(accountId, reset, { immediate: true })
watch(month, () => { date.value = '' })
const defaultDate = computed(() => month.value === context.value.currentMonth ? new Date().toISOString().slice(0, 10) : lastDay(month.value))
/** Savings accounts add interest up over the year and pay it out once: it is entered beside the balance (D-0030). */
const takesAccrued = computed(() => account.value?.mode === 'total' && account.value.reportingClass === 'cash')
const figureOf = (text: string) => Number(text.trim().replace(/\s/g, '').replace(',', '.').replace(/^−/, '-'))
/** Balance and accrued interest together, once both read as numbers and some interest is entered. */
const valueWithAccrued = computed(() => {
  const held = figureOf(balance.value || '0'), interest = figureOf(accrued.value || '0')
  return takesAccrued.value && interest > 0 && Number.isFinite(held) ? held + interest : null
})

async function save() {
  if (!account.value) return
  busy.value = true
  outcome.value = null
  invalid.value = undefined
  const body: Record<string, unknown> = { month: month.value, ...(date.value ? { date: date.value } : {}), ...(note.value ? { note: note.value } : {}) }
  if (account.value.mode === 'total') {
    Object.assign(body, { balance: balance.value, currency: currency.value, ...(takesAccrued.value && accrued.value.trim() ? { accrued: accrued.value } : {}) })
  }
  else Object.assign(body, {
    complete: complete.value,
    pockets: pockets.value.filter(p => p.currency && p.amount !== ''),
    holdings: holdings.value.filter(h => h.symbol && h.quantity !== '').map(h => ({ symbol: h.symbol, quantity: h.quantity,
      ...(h.price ? { price: h.price, priceCurrency: h.priceCurrency } : {}), kind: account.value!.reportingClass === 'crypto' ? 'token' : 'security' })),
  })
  const result = await send<ValueResult>('POST', `/api/accounts/${account.value.id}/values`, body)
  busy.value = false
  if (!result.ok) {
    invalid.value = result.error.field?.split('.')[0]
    outcome.value = { tone: 'error', text: result.error.message }
    return
  }
  const r = result.data
  outcome.value = r.inserted === 0 && r.prices === 0 ? { tone: 'stale', text: 'No change' }
    : { tone: 'ok', text: r.corrections ? 'Corrected' : 'Saved' }
}
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Enter value" help="Type what an account was worth at the end of a month. Use it for anything you have no file for, or to correct a figure." />
    <section v-if="!account" class="tile empty-tile" aria-label="Manual value">
      <EmptyState title="No accounts yet" text="Add an account first. Then enter its month-end value here."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }]" />
    </section>
    <section v-else class="tile entry-panel entry-split entry-narrow" aria-label="Value">
      <div class="fields">
        <EntryField label="Account" for="v-account">
          <select id="v-account" v-model="accountId">
            <option v-for="a in open" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </EntryField>
        <EntryField label="Month" for="v-month" :invalid="invalid === 'month'" hint="The month this value belongs to">
          <input id="v-month" v-model="month" type="month" :max="context.currentMonth" required placeholder="YYYY-MM" pattern="\d{4}-\d{2}">
        </EntryField>
        <EntryField label="Date" for="v-date" :invalid="invalid === 'date'" hint="Leave empty for the last day of the month">
          <input id="v-date" v-model="date" type="date" :min="month + '-01'" :max="defaultDate" :placeholder="defaultDate">
        </EntryField>
        <EntryField label="Note" for="v-note" :invalid="invalid === 'note'" hint="Optional: where the figure comes from">
          <input id="v-note" v-model="note" maxlength="300" placeholder="e.g. statement 31 Oct" autocomplete="off">
        </EntryField>
      </div>

      <form class="rows" @submit.prevent="save">
        <template v-if="account.mode === 'total'">
          <label class="label" for="v-balance">{{ account.reportingClass === 'liability' ? 'Owed' : 'Balance' }}</label>
          <p class="figure" :class="{ invalid: invalid === 'balance' }">
            <input id="v-balance" v-model="balance" class="figure-input" inputmode="decimal" required autocomplete="off" placeholder="0">
            <select v-model="currency" aria-label="Currency" class="figure-unit short">
              <option v-for="c in [...new Set([...account.pockets.map(p => p.currency), context.baseCurrency])]" :key="c" :value="c">{{ c }}</option>
            </select>
          </p>
          <div v-if="takesAccrued" class="accrued-entry" :class="{ invalid: invalid === 'accrued' }">
            <label for="v-accrued">Accrued interest <small>optional</small></label>
            <span class="accrued-entry-input">
              <input id="v-accrued" v-model="accrued" class="amount" inputmode="decimal" autocomplete="off" placeholder="0" aria-describedby="v-accrued-help">
              <span class="mono">{{ currency }}</span>
            </span>
            <p id="v-accrued-help" class="micro">
              Interest the bank has added up but not paid out. It counts in the account's value, apart from the balance you can withdraw.
              <template v-if="valueWithAccrued !== null"><b>Value {{ money(valueWithAccrued, currency) }}</b></template>
            </p>
          </div>
        </template>
        <template v-else>
          <div class="entry-line">
            <div><h2>Cash by currency</h2><p class="micro">One row per currency held in the account</p></div>
            <button type="button" class="add" @click="pockets.push({ currency: '', amount: '' })">Add currency</button>
          </div>
          <div v-for="(p, i) in pockets" :key="'p' + i" class="row-input" :class="{ invalid: invalid === 'pockets' }">
            <input v-model="p.currency" aria-label="Currency" maxlength="10" :placeholder="context.baseCurrency" class="mono" autocapitalize="characters" autocorrect="off" spellcheck="false">
            <input v-model="p.amount" aria-label="Amount" class="amount" inputmode="decimal" placeholder="0">
            <button type="button" class="remove" aria-label="Remove" @click="pockets.splice(i, 1)">×</button>
          </div>
          <div class="entry-line rule">
            <div><h2>Holdings</h2><p class="micro">Quantity of each, and the price per unit if you know it</p></div>
            <button type="button" class="add" @click="holdings.push({ symbol: '', quantity: '', price: '', priceCurrency: context.baseCurrency })">Add holding</button>
          </div>
          <div v-for="(h, i) in holdings" :key="'h' + i" class="row-input holding">
            <input v-model="h.symbol" aria-label="Symbol" maxlength="30" placeholder="Symbol" class="mono" autocapitalize="characters" autocorrect="off" spellcheck="false">
            <input v-model="h.quantity" aria-label="Quantity" class="amount" inputmode="decimal" placeholder="Quantity">
            <input v-model="h.price" aria-label="Price" class="amount" inputmode="decimal" placeholder="Price per unit">
            <select v-model="h.priceCurrency" aria-label="Price currency">
              <option v-for="c in [...new Set([context.baseCurrency, 'SEK', 'EUR', 'USD'])]" :key="c" :value="c">{{ c }}</option>
            </select>
            <button type="button" class="remove" aria-label="Remove" @click="holdings.splice(i, 1)">×</button>
          </div>
          <label class="check"><input v-model="complete" type="checkbox">
            <span><b>This is the whole account</b>Anything not listed here counts as sold or moved out from this date.</span>
          </label>
        </template>
        <div class="actions">
          <EntryNote :tone="outcome?.tone" :text="outcome?.text" />
          <button type="submit" class="primary" :disabled="busy" :aria-busy="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
        </div>
      </form>
    </section>
  </main>
</template>
