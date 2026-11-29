<script setup lang="ts">
import type { BrokerDetail } from '#shared/types/dashboard'

/**
 * Broker account: value history, holdings, recent flows and, for ISK and KF only, the schablon tax estimate.
 * The history is stacked by holding, in the colours of the holdings table, when the account's holdings are on
 * record; an account known only by its total keeps one column per month.
 */
const props = defineProps<{ detail: BrokerDetail }>()

// Months before the account held anything are not history.
const held = computed(() => props.detail.history.slice(Math.max(0, props.detail.history.findIndex(month => Number(month.value) !== 0))))
const { ranges, range, months: shown, note } = useHistoryRange(() => held.value)
const { series, months, guides } = useStackedHistory(() => props.detail.series, () => shown.value, {
  rows: month => [['Deposits', money(month.deposits)] as const],
})
/** True when the history is split by holding. */
const split = computed(() => props.detail.series.length > 1)
/**
 * Which prices the holdings are valued at, by month ("At last trade prices, Aug–Oct 2026"): a price that has
 * gone stale is then plain to see. A price of a trade is said to be one; anything else is a price of that day.
 */
const priceNote = computed(() => {
  const pricing = props.detail.pricing
  if (!pricing) return ''
  const month = (date: string) => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) })
  const from = month(pricing.from), to = month(pricing.to)
  const months = monthKey(from) === monthKey(to) ? monthName(to)
    : from.year === to.year ? `${monthShort(from)}–${monthName(to)}` : `${monthName(from)}–${monthName(to)}`
  return (pricing.lastTrade ? 'At last trade prices, ' : 'At prices from ') + months
})
/** A price from before the month in progress carries its day, so it is not read as today's. */
const current = computed(() => props.detail.history.at(-1))
const stale = (priced?: string) => Boolean(priced && current.value && priced.slice(0, 7) < monthKey(current.value))
/** The value that neither the holdings nor a cash balance explain, when there is any: it gets a line of explanation. */
const unexplained = computed(() => props.detail.holdings.find(holding => holding.rest === 'unexplained'))
const hasCash = computed(() => props.detail.holdings.some(holding => holding.rest === 'cash'))
const tax = computed(() => props.detail.tax)
const valueEntry = computed(() => ({ path: '/entry/value', query: { account: props.detail.slug } }))
</script>

<template>
  <main class="frame detail broker">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <div class="broker-layout">
      <div class="broker-main">
        <section class="tile chart-tile broker-history" :class="{ 'is-split': split }" aria-labelledby="broker-value-title">
          <div class="chart-tile-head">
            <div>
              <h2 id="broker-value-title" class="label">Value</h2>
              <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
              <p class="change">
                <span class="delta" :data-direction="detail.yearChange < 0 ? 'down' : 'up'">{{ percent(detail.yearChange, 1, true) }}</span><span>12M</span>
              </p>
            </div>
            <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
          </div>
          <div v-if="split" class="chart-subhead holding-chart-head">
            <h3>History by holding</h3>
            <div class="series-key" aria-label="Holdings in the chart">
              <span v-for="key in series" :key="key.label"><i class="swatch" aria-hidden="true" :style="{ '--swatch': key.color }" />{{ key.label }}</span>
            </div>
            <span v-if="note" class="mono class-note">{{ note }}</span>
          </div>
          <div v-else class="chart-subhead"><h3>History</h3><p class="mono broker-open-key"><template v-if="note">{{ note }} · </template><i class="swatch" aria-hidden="true" />Not closed</p></div>
          <MonthlyColumns class="detail-plot" :months="months" :series="series" :guides="guides" :outline-open="!split"
            :status="month => month.state === 'open' ? 'Not closed' : month.state === 'backfill' ? 'Backfilled' : 'Closed'"
            :label="split
              ? 'Month-end account value in SEK, stacked by holding. Arrow keys explore months. Escape closes details.'
              : 'Monthly account value in SEK. Use arrow keys to explore and Escape to dismiss.'" />
        </section>
        <section class="broker-holdings" aria-labelledby="holdings-title">
          <div class="statement-head"><h2 id="holdings-title">Holdings</h2><p class="label">{{ priceNote ? priceNote + ' · SEK' : 'SEK' }}</p></div>
          <p v-if="detail.holdings.length" class="phone-note">Units and price show on a wider screen.</p>
          <div v-if="!detail.holdings.length" class="holdings-empty">
            <i class="holdings-empty-mark" aria-hidden="true"><b /><b /><b /></i>
            <div>
              <p class="holdings-empty-title">No holdings recorded</p>
              <p>This account is followed by its total value, so the history shows one column per month. Once its holdings are recorded, the chart and this list are split by holding.</p>
              <p class="holdings-empty-actions">
                <NuxtLink class="quiet-link" :to="valueEntry">Enter value</NuxtLink><NuxtLink class="quiet-link" to="/entry/import">Import file</NuxtLink>
              </p>
            </div>
          </div>
          <div v-else class="statement-scroll" role="region" aria-labelledby="holdings-title" tabindex="0">
            <table class="statement-table">
              <thead>
                <tr><th scope="col">Holding</th><th scope="col" class="wide-only">Units</th><th scope="col" class="wide-only">Price</th><th scope="col">Value</th><th scope="col">Share</th><th scope="col">Return</th></tr>
              </thead>
              <tbody>
                <tr v-for="holding in detail.holdings" :key="holding.name" :class="{ 'is-rest': holding.rest }">
                  <th scope="row">
                    <i v-if="holding.color" class="swatch holding-swatch" aria-hidden="true" :style="{ '--swatch': holding.color }" />{{ holding.name }}<small v-if="holding.kind" class="position-kind">{{ holding.kind }}</small>
                  </th>
                  <td class="wide-only">{{ holding.units === null ? '—' : fmt(holding.units) }}</td>
                  <td class="wide-only" :title="holding.priced ? 'Price of ' + shortDate(holding.priced) : undefined">
                    {{ holding.price === null ? '—' : decimal(holding.price) }}<small v-if="holding.currency" class="position-currency">{{ holding.currency }}</small><small v-if="stale(holding.priced)" class="position-priced">{{ dayOfMonth(holding.priced!) }}</small>
                  </td>
                  <td class="position-value">{{ fmt(holding.value) }}</td>
                  <td>{{ percent(holding.share, 1) }}</td>
                  <td :class="{ delta: holding.change !== null }" :data-direction="holding.change !== null && holding.change < 0 ? 'down' : 'up'">
                    {{ holding.change === null ? '—' : percent(holding.change, 1, true) }}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr class="total-row"><th scope="row">Total</th><td class="wide-only" /><td class="wide-only" /><td>{{ fmt(detail.value) }}</td><td>100%</td><td /></tr>
              </tfoot>
            </table>
          </div>
          <p v-if="unexplained" class="holdings-note">
            <b>{{ unexplained.name }}</b> is the account's value beyond the holdings at these prices{{ hasCash ? ' and the cash on record' : '' }}:
            price changes since then{{ hasCash ? '' : ' and any cash' }}.<template v-if="!hasCash"> No cash balance is on record, so it is not shown as cash.</template>
          </p>
        </section>
      </div>
      <div class="tile broker-activity">
        <section v-if="tax" aria-labelledby="broker-tax-title">
          <div class="statement-head"><h2 id="broker-tax-title">{{ tax.label }}</h2><p class="label">{{ tax.year }} · YTD</p></div>
          <div class="tax-hero">
            <p class="number"><span>{{ fmt(tax.estimate) }}</span><span class="unit">SEK</span></p>
            <p class="label">Estimate</p>
          </div>
          <table class="statement-table broker-taxes" aria-label="Quarterly schablon inputs in SEK">
            <thead><tr><th scope="col">Quarter</th><th scope="col">Opening</th><th scope="col">Deposits</th></tr></thead>
            <tbody>
              <tr v-for="quarter in tax.quarters" :key="quarter.label">
                <th scope="row">{{ quarter.label }}</th><td>{{ fmt(quarter.opening) }}</td><td>{{ fmt(quarter.deposits) }}</td>
              </tr>
            </tbody>
          </table>
          <dl class="tax-inputs">
            <dt>Schablon base</dt><dd class="mono">{{ money(tax.base) }}</dd>
            <template v-if="Number(tax.allowance) > 0"><dt>Tax-free allowance</dt><dd class="mono">−{{ money(tax.allowance) }}</dd></template>
            <dt>Rates</dt><dd class="mono">{{ percent(tax.schablonRate, 2) }} × {{ percent(tax.taxRate) }}</dd>
          </dl>
        </section>
        <section class="broker-flows" aria-labelledby="broker-flows-title">
          <div class="statement-head"><h2 id="broker-flows-title">Deposits and payouts</h2><p class="label">Latest · SEK</p></div>
          <p v-if="!detail.flows.length" class="empty-line">No deposits, withdrawals or dividends recorded.</p>
          <table v-else class="statement-table" aria-labelledby="broker-flows-title">
            <thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Detail</th><th scope="col">Amount</th></tr></thead>
            <tbody>
              <tr v-for="(flow, index) in detail.flows" :key="index">
                <th scope="row">{{ flow.date }}</th><td>{{ flow.type }}</td><td>{{ flow.detail }}</td><td>{{ signed(flow.amount) }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  </main>
</template>
