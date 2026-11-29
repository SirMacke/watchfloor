<script setup lang="ts">
import type { AccountRow, AccountsResponse } from '#shared/types/dashboard'

useHead({ title: 'Accounts' })
const { data } = await useFetch<AccountsResponse>('/api/accounts')
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Accounts unavailable', fatal: true })
const accounts = computed(() => data.value!)
const route = useRoute()
const Link = resolveComponent('NuxtLink')

const STATUS = { ok: 'Fresh', stale: 'Stale', action: 'Action', manual: 'Manual' }
const total = computed(() => Number(accounts.value.total))
const latest = (row: AccountRow) => Number(row.history.at(-1) ?? 0)
const native = (row: AccountRow) => row.native &&
  (['BTC', 'ETH'].includes(row.native.currency) ? coins(row.native.amount) : fmt(row.native.amount)) + ' ' + row.native.currency
const trend = (row: AccountRow) => row.history.map(value => value === null ? null : Number(value))
const trendLabel = (row: AccountRow) => '12-month value · ' + accounts.value.historyLabel +
  (row.history.includes(null) ? ' · months without a value are left out' : '')
</script>

<template>
  <main class="frame detail accounts">
    <div class="detail-head accounts-head">
      <h1>Accounts</h1>
      <dl class="accounts-total">
        <dt class="label">Assets</dt>
        <dd class="number"><span>{{ fmt(accounts.total) }}</span><span class="unit">SEK</span></dd>
      </dl>
    </div>
    <section v-if="!accounts.groups.length" class="tile empty-tile" aria-label="Accounts">
      <EmptyState title="No accounts yet" text="Add the first one: a bank account, a broker, a wallet or a loan. Then enter its value or import a file."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }]" />
    </section>
    <div v-else class="tile account-register">
      <div class="account-grid register-labels" aria-hidden="true">
        <span>Account</span><span>Institution</span><span>SEK</span><span>Share</span><span>12M</span><span>Freshness</span>
        <span class="register-mobile">SEK · Share</span>
      </div>
      <div>
        <section v-for="group in accounts.groups" :id="group.id" :key="group.id" class="register-group"
          :class="{ 'is-target': route.hash === '#' + group.id }" :aria-labelledby="group.id + '-title'"
          :style="{ '--swatch': group.asset === 'loan' ? 'var(--quiet)' : `var(--${group.asset})` }">
          <div class="group-heading account-grid">
            <h2 :id="group.id + '-title'"><i class="swatch" aria-hidden="true" />{{ group.label }}</h2>
            <span class="group-total">{{ fmt(group.total) }}</span>
            <span class="group-share" title="Share of assets">{{ percent(Number(group.total) / total, 1) }}</span>
          </div>
          <ul>
            <li v-for="row in group.accounts" :key="row.name">
              <component :is="row.href ? Link : 'div'" class="account-grid account-row" :to="row.href">
                <span class="account-name">{{ row.name }}</span>
                <span class="account-institution">{{ row.institution }}</span>
                <span class="mono account-value">{{ fmt(latest(row)) }}<small class="account-unit"> SEK</small>
                  <small v-if="row.native" class="account-native">{{ native(row) }}</small>
                </span>
                <span class="mono account-share" title="Share of assets">{{ percent(latest(row) / total, 1) }}</span>
                <Sparkline :values="trend(row)" :label="trendLabel(row)" />
                <span class="account-status" :class="row.freshness" :title="STATUS[row.freshness] + ' · ' + row.age">
                  <i class="lamp" aria-hidden="true" />
                  <span class="status-label">{{ row.freshness === 'ok' ? row.age : STATUS[row.freshness] }}</span>
                  <span v-if="row.freshness !== 'ok'" class="status-age">· {{ row.age }}</span>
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
