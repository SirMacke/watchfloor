<script setup lang="ts">
import type { AccountRow, AccountsResponse, Freshness } from '#shared/types/dashboard'

useHead({ title: 'Accounts' })
const { data } = await useFetch<AccountsResponse>('/api/accounts')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Accounts unavailable', fatal: true })
const accounts = computed(() => data.value!)
const route = useRoute()
const Link = resolveComponent('NuxtLink')

const STATUS: Record<Freshness, string> = { ok: 'Updated', stale: 'Stale', action: 'Login needed', manual: 'Manual' }
const HELP: Record<Freshness, string> = {
  ok: 'The data is current',
  stale: 'The latest data is older than this account allows: import a newer file or enter a value',
  action: 'The connection needs a new login before it can update',
  manual: 'Valued by hand and reviewed on a schedule',
}
const ACCRUED_HELP = 'Accrued interest: counted in the value, but the bank has not paid it out yet, so it cannot be withdrawn'
const total = computed(() => Number(accounts.value.total))
const latest = (row: AccountRow) => Number(row.history.at(-1) ?? 0)
const native = (row: AccountRow) => row.native &&
  (['BTC', 'ETH'].includes(row.native.currency) ? coins(row.native.amount) : fmt(row.native.amount)) + ' ' + row.native.currency
const trend = (row: AccountRow) => row.history.map(value => value === null ? null : Number(value))
const trendLabel = (row: AccountRow) => '12-month value · ' + accounts.value.historyLabel +
  (row.history.includes(null) ? ' · months without a value are left out' : '')
const closedIn = (row: AccountRow) => monthName({ year: Number(row.closed!.slice(0, 4)), month: Number(row.closed!.slice(5, 7)) })

/**
 * Accounts that hold nothing, closed or emptied, fold into one line per group so the list shows what
 * is held. An account without a value this month is not "at 0": it stays in view.
 */
const atZero = (row: AccountRow) => Boolean(row.closed) || (row.history.at(-1) != null && latest(row) === 0)
const groups = computed(() => accounts.value.groups.map((group) => {
  const zero = group.accounts.filter(atZero), closed = zero.filter(row => row.closed).length
  const count = zero.length === 1 ? '1 account at 0' : zero.length + ' accounts at 0'
  return { ...group, held: group.accounts.filter(row => !atZero(row)), zero,
    zeroLabel: count + (closed === zero.length ? ' · closed' : closed ? ` · ${closed} closed` : '') }
}))
const shown = ref<string[]>([])
const toggle = (id: string) => { shown.value = shown.value.includes(id) ? shown.value.filter(item => item !== id) : [...shown.value, id] }
/** List entries of a group: what is held, then the fold line (`row: null`), then the folded accounts when open. */
const entries = (group: (typeof groups.value)[number]): { row: AccountRow | null }[] => [
  ...group.held.map(row => ({ row })),
  ...(group.zero.length ? [{ row: null }] : []),
  ...(shown.value.includes(group.id) ? group.zero.map(row => ({ row })) : []),
]
</script>

<template>
  <main class="frame detail accounts">
    <div class="detail-head accounts-head">
      <h1>Accounts</h1>
      <div class="accounts-side">
        <dl class="accounts-total">
          <dt class="label">Assets</dt>
          <dd class="number"><span>{{ fmt(accounts.total) }}</span><span class="unit">{{ instanceCurrency() }}</span></dd>
        </dl>
        <NuxtLink v-if="accounts.groups.length" class="pill" to="/entry/accounts?new">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>Add account
        </NuxtLink>
      </div>
    </div>
    <section v-if="!accounts.groups.length" class="tile empty-tile" aria-label="Accounts">
      <EmptyState title="No accounts yet" text="Add the first one: a bank account, a broker, a wallet or a loan. Then enter its value or import a file."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }]" />
    </section>
    <div v-else class="tile account-register">
      <div class="account-grid register-labels" aria-hidden="true">
        <span>Account</span><span>Institution</span><span>{{ instanceCurrency() }}</span><span>Share</span><span>12 months</span><span>Updated</span>
        <span class="register-mobile">{{ instanceCurrency() }} · Share</span>
      </div>
      <div>
        <section v-for="group in groups" :id="group.id" :key="group.id" class="register-group"
          :class="{ 'is-target': route.hash === '#' + group.id }" :aria-labelledby="group.id + '-title'"
          :style="{ '--swatch': group.asset === 'loan' ? 'var(--quiet)' : `var(--${group.asset})` }">
          <div class="group-heading account-grid">
            <h2 :id="group.id + '-title'">
              <NuxtLink class="group-link" :to="'/assets/' + group.id" :title="'All of ' + group.label + ': the sum and every account in it'">
                <i class="swatch" aria-hidden="true" />{{ group.label }}<i class="account-arrow" aria-hidden="true" />
              </NuxtLink>
            </h2>
            <span class="group-total">{{ fmt(group.total) }}</span>
            <span class="group-share" title="Share of assets">{{ percent(Number(group.total) / total, 1) }}</span>
          </div>
          <ul>
            <li v-for="({ row }, index) in entries(group)" :key="row ? row.institution + row.name : index"
              :class="row ? { 'is-zero': atZero(row) } : 'zero-line'">
              <button v-if="!row" type="button" class="zero-toggle" :aria-expanded="shown.includes(group.id)" @click="toggle(group.id)">
                <span>{{ group.zeroLabel }}</span><b>{{ shown.includes(group.id) ? 'Hide' : 'Show' }}</b>
              </button>
              <component :is="row.href ? Link : 'div'" v-else class="account-grid account-row" :to="row.href">
                <span class="account-name">{{ row.name }}</span>
                <span class="account-institution">{{ row.institution }}</span>
                <span class="mono account-value">{{ fmt(latest(row)) }}<small class="account-unit">{{ ' ' + instanceCurrency() }}</small>
                  <small v-if="row.native" class="account-native">{{ native(row) }}</small>
                  <small v-if="row.accrued" class="account-native account-accrued" :title="ACCRUED_HELP"><span class="wide-word">incl. </span>{{ fmt(row.accrued) }} <span>accrued</span></small>
                </span>
                <span class="mono account-share" title="Share of assets">{{ percent(latest(row) / total, 1) }}</span>
                <Sparkline :values="trend(row)" :label="trendLabel(row)" />
                <span v-if="row.closed" class="account-status closed" :title="'Closed in ' + closedIn(row) + '. Its history is kept.'">
                  <i class="lamp" aria-hidden="true" />
                  <span class="status-label">Closed</span>
                  <span class="status-age">· {{ closedIn(row) }}</span>
                </span>
                <span v-else class="account-status" :class="row.freshness" :title="HELP[row.freshness] + ' · last update ' + row.age + ' ago'">
                  <i class="lamp" aria-hidden="true" />
                  <span class="status-label">{{ row.freshness === 'ok' ? row.age + ' ago' : STATUS[row.freshness] }}</span>
                  <span v-if="row.freshness === 'stale' || row.freshness === 'manual'" class="status-age">· {{ row.age }}</span>
                </span>
                <i v-if="row.href" class="account-arrow" aria-hidden="true" />
              </component>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </main>
</template>
