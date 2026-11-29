<script setup lang="ts">
import type { ClassAccount, ClassDetail, Freshness } from '#shared/types/dashboard'

/**
 * A class page (Cash & savings, Brokerage, …): the sum, every account's history stacked into it, and the
 * accounts themselves, each a link to its own page.
 */
const props = defineProps<{ detail: ClassDetail }>()

const liability = computed(() => props.detail.asset === 'loan')
const { ranges, range, months: shown, note } = useHistoryRange(() => props.detail.history)
/** Only the accounts that held something in the months on screen. */
const { series, months, guides } = useStackedHistory(() => props.detail.series, () => shown.value)

const change = computed(() => {
  if (props.detail.yearAgo === null) return null
  const before = Number(props.detail.yearAgo), delta = Number(props.detail.value) - before
  return { delta, rate: before > 0 ? delta / before : null }
})

const STATUS: Record<Freshness, string> = { ok: 'Updated', stale: 'Out of date', action: 'Login needed', manual: 'Entered by hand' }
const HELP: Record<Freshness, string> = {
  ok: 'The data is current',
  stale: 'The latest data is older than this account allows: import a newer file or enter a value',
  action: 'The connection needs a new login before it can update',
  manual: 'Valued by hand and reviewed on a schedule',
}
const ACCRUED_HELP = 'Accrued interest: counted in the value, but the bank has not paid it out yet, so it cannot be withdrawn'
const closedIn = (row: ClassAccount) => monthName({ year: Number(row.closed!.slice(0, 4)), month: Number(row.closed!.slice(5, 7)) })
const yearChange = (row: ClassAccount) => row.yearAgo === null ? null : Number(row.value) - Number(row.yearAgo)

/** Accounts that hold nothing, closed or emptied, fold into one line, as on the Accounts list. */
const atZero = (row: ClassAccount) => Boolean(row.closed) || Number(row.value) === 0
const held = computed(() => props.detail.accounts.filter(row => !atZero(row)))
const zero = computed(() => props.detail.accounts.filter(atZero))
const zeroLabel = computed(() => {
  const closed = zero.value.filter(row => row.closed).length, count = zero.value.length
  return (count === 1 ? '1 account at 0' : count + ' accounts at 0') + (closed === count ? ' · closed' : closed ? ` · ${closed} closed` : '')
})
const showZero = ref(false)
const rows = computed(() => [...held.value, ...(showZero.value || !held.value.length ? zero.value : [])])
const side = computed(() => Boolean(props.detail.currencies || props.detail.coins))
</script>

<template>
  <main class="frame detail class-detail" :style="{ '--class': liability ? 'var(--quiet)' : `var(--${detail.asset})` }">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" root />
    <section class="tile chart-tile class-history" aria-labelledby="class-value-title">
      <div class="chart-tile-head">
        <div>
          <h2 id="class-value-title" class="label">{{ liability ? 'Owed' : 'Value' }} · {{ detail.accounts.length === 1 ? '1 account' : detail.accounts.length + ' accounts' }}</h2>
          <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
          <p v-if="change" class="change">
            <span :class="{ delta: !liability }" :data-direction="change.delta < 0 ? 'down' : 'up'">{{ signed(change.delta) }}</span>
            <span v-if="change.rate !== null">{{ percent(change.rate, 1, true) }}</span><span>12 months</span>
          </p>
          <p v-if="detail.accrued" class="class-accrued-line" :title="ACCRUED_HELP">
            Includes <b class="mono">{{ fmt(detail.accrued) }}</b> SEK accrued interest, not paid out yet
          </p>
        </div>
        <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
      </div>
      <div class="chart-subhead class-chart-head">
        <h3>History by account</h3>
        <div class="series-key" aria-label="Accounts in the chart">
          <span v-for="key in series" :key="key.label"><i class="swatch" aria-hidden="true" :style="{ '--swatch': key.color }" />{{ key.label }}</span>
        </div>
        <span v-if="note" class="mono class-note">{{ note }}</span>
      </div>
      <MonthlyColumns class="class-plot" :months="months" :series="series" :guides="guides"
        :status="month => month.state === 'open' ? 'Not closed' : month.state === 'backfill' ? 'Backfilled' : 'Closed'"
        :label="`Month-end ${liability ? 'debt' : 'value'} per account in SEK. Arrow keys explore months. Escape closes details.`" />
    </section>
    <div class="class-lower" :class="{ 'with-side': side }">
      <section class="class-accounts" aria-labelledby="class-accounts-title">
        <div class="statement-head account-section-head">
          <h2 id="class-accounts-title">Accounts</h2>
          <span class="label">{{ held.length }} with a balance · SEK</span>
        </div>
        <div class="class-list">
          <div class="class-row class-labels" aria-hidden="true">
            <span>Account</span><span>{{ liability ? 'Owed' : 'Value' }}</span><span>Share</span><span>12 months</span><span>Updated</span>
          </div>
          <ul>
            <li v-for="row in rows" :key="row.id" :class="{ 'is-zero': atZero(row) }">
              <NuxtLink class="class-row" :to="row.href">
                <span class="class-name">
                  <i class="swatch" aria-hidden="true" :class="{ 'swatch-outline': !row.color }" :style="row.color ? { '--swatch': row.color } : undefined" />
                  <span><b>{{ row.name }}</b><small>{{ row.institution }}</small></span>
                </span>
                <span class="mono class-value">{{ fmt(row.value) }}
                  <small v-if="row.accrued" class="class-accrued" :title="ACCRUED_HELP">incl. {{ fmt(row.accrued) }} accrued</small>
                </span>
                <span class="mono class-share">{{ atZero(row) ? '—' : percent(row.share, 1) }}</span>
                <span class="mono class-change" :class="{ delta: !liability && yearChange(row) }" :data-direction="(yearChange(row) ?? 0) < 0 ? 'down' : 'up'">
                  {{ yearChange(row) === null ? '—' : signed(yearChange(row)!) }}
                </span>
                <span v-if="row.closed" class="account-status closed" :title="'Closed in ' + closedIn(row) + '. Its history is kept.'">
                  <i class="lamp" aria-hidden="true" /><span class="status-label">Closed</span><span class="status-age">· {{ closedIn(row) }}</span>
                </span>
                <span v-else class="account-status" :class="row.freshness" :title="HELP[row.freshness] + ' · last update ' + row.age + ' ago'">
                  <i class="lamp" aria-hidden="true" />
                  <span class="status-label">{{ row.freshness === 'ok' ? row.age + ' ago' : STATUS[row.freshness] }}</span>
                </span>
                <i class="account-arrow" aria-hidden="true" />
              </NuxtLink>
            </li>
            <li v-if="zero.length && held.length" class="zero-line">
              <button type="button" class="zero-toggle" :aria-expanded="showZero" @click="showZero = !showZero">
                <span>{{ zeroLabel }}</span><b>{{ showZero ? 'Hide' : 'Show' }}</b>
              </button>
            </li>
          </ul>
        </div>
      </section>
      <section v-if="detail.currencies" class="class-side" aria-labelledby="class-split-title">
        <div class="statement-head account-section-head">
          <h2 id="class-split-title">By currency</h2><span class="label">Held now</span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table pockets-table" aria-labelledby="class-split-title">
            <thead>
              <tr><th scope="col">Currency</th><th scope="col">Amount</th><th scope="col" title="SEK per unit of the currency">Rate</th><th scope="col">SEK</th></tr>
            </thead>
            <tbody>
              <tr v-for="pocket in detail.currencies" :key="pocket.currency">
                <th scope="row">{{ pocket.currency }}</th>
                <td>{{ pocket.currency === 'SEK' ? fmt(pocket.native) : decimal(pocket.native) }}</td>
                <td>{{ pocket.currency === 'SEK' ? '—' : fxRate(pocket.fx) }}</td>
                <td>{{ fmt(pocket.sek) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section v-else-if="detail.coins" class="class-side" aria-labelledby="class-split-title">
        <div class="statement-head account-section-head">
          <h2 id="class-split-title">By coin</h2><span class="label">Held now</span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table pockets-table" aria-labelledby="class-split-title">
            <thead><tr><th scope="col">Coin</th><th scope="col">Units</th><th scope="col">SEK</th><th scope="col">Share</th></tr></thead>
            <tbody>
              <tr v-for="coin in detail.coins" :key="coin.symbol">
                <th scope="row" :title="coin.name">{{ coin.symbol }}</th>
                <td>{{ coins(coin.units) }}</td><td>{{ fmt(coin.value) }}</td><td>{{ percent(coin.share) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </main>
</template>
