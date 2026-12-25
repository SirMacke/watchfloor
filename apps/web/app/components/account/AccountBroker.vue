<script setup lang="ts">
import type { BrokerDetail } from '#shared/types/dashboard'

/**
 * Broker account: value history, holdings, the last twelve months as paid in, taken out and growth, recent money
 * in and out and, for ISK and KF only, the schablon tax estimate. The history is stacked by holding, in the
 * colours of the holdings table, when the account's holdings are on record; an account known only by its total
 * keeps one column per month.
 */
const props = defineProps<{ detail: BrokerDetail }>()

// Months before the account held anything are not history.
const held = computed(() => props.detail.history.slice(Math.max(0, props.detail.history.findIndex(month => Number(month.value) !== 0))))
const { ranges, range, months: shown, note } = useHistoryRange(() => held.value, { empty: month => Number(month.value) === 0 })
const { series, months, guides, stateKey, status } = useStackedHistory(() => props.detail.series, () => shown.value, {
  rows: month => Number(month.deposits) ? [['Deposits', money(month.deposits)] as const] : [],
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
/** What is held: the holdings and, where a cash balance is on record, the cash. */
const rows = computed(() => props.detail.holdings.filter(holding => holding.rest !== 'unexplained'))
/**
 * The value that neither the holdings at their prices nor a cash balance explain, when there is any. It is not a
 * holding: it stands under them, above the total, as the step from what they add up to to the account's value.
 */
const remainder = computed(() => props.detail.holdings.find(holding => holding.rest === 'unexplained'))
const REMAINDER_HELP = 'The account\'s value beyond the holdings at the prices above: what their prices have moved since then, and any cash or trade that is not on record.'
const tax = computed(() => props.detail.tax)
const year = computed(() => props.detail.year)
const yearChange = computed(() => year.value ? Number(props.detail.value) - Number(year.value.opening) : 0)
const GROWTH_HELP = 'The change in value beyond what was paid in and taken out: price changes, dividends kept in the account, and fees.'
const valueEntry = computed(() => ({ path: '/entry/value', query: { account: props.detail.slug } }))
/** The side tile is there when it has a tax estimate, a year to sum up or a movement to list. */
const hasSide = computed(() => Boolean(tax.value || year.value || props.detail.flows.length || props.detail.flowsOmitted))
/** An account that holds nothing has no holdings to ask for. */
const showHoldings = computed(() => props.detail.holdings.length > 0 || Number(props.detail.value) !== 0)
</script>

<template>
  <main class="frame detail broker">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <div class="broker-layout" :class="{ 'is-single': !hasSide }">
      <div class="broker-main">
        <section class="tile chart-tile broker-history" :class="{ 'is-split': split }" aria-labelledby="broker-value-title">
          <div class="chart-tile-head">
            <div>
              <h2 id="broker-value-title" class="label">Value</h2>
              <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
              <p v-if="detail.yearChange !== null" class="change">
                <span class="delta" :data-direction="detail.yearChange < 0 ? 'down' : 'up'">{{ percent(detail.yearChange, 1, true) }}</span><span>12M</span>
              </p>
            </div>
            <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
          </div>
          <div class="chart-subhead holding-chart-head">
            <h3>{{ split ? 'History by holding' : 'History' }}</h3>
            <SeriesKeys :series="split ? series : []" :state="stateKey" :color="split ? undefined : 'var(--broker)'"
              :label="split ? 'Holdings in the chart' : 'Months in the chart'" />
            <span v-if="note" class="mono class-note">{{ note }}</span>
          </div>
          <MonthlyColumns class="detail-plot" :months="months" :series="series" :guides="guides" :status="status"
            :label="split
              ? `Month-end account value in ${instanceCurrency()}, stacked by holding. Arrow keys explore months. Escape closes details.`
              : `Monthly account value in ${instanceCurrency()}. Use arrow keys to explore and Escape to dismiss.`" />
        </section>
        <section v-if="showHoldings" class="broker-holdings" aria-labelledby="holdings-title">
          <div class="statement-head"><h2 id="holdings-title">Holdings</h2><p class="label">{{ priceNote ? priceNote + ' · ' + instanceCurrency() : instanceCurrency() }}</p></div>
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
                <tr v-for="holding in rows" :key="holding.name" :class="{ 'is-rest': holding.rest }">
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
                <tr v-if="remainder" class="remainder-row" :title="REMAINDER_HELP">
                  <th scope="row">
                    <i class="swatch holding-swatch swatch-hollow" aria-hidden="true" :style="{ '--swatch': remainder.color ?? 'var(--broker)' }" />{{ remainder.name }}<small class="position-kind remainder-since">since the prices above</small>
                  </th>
                  <td class="wide-only" /><td class="wide-only" />
                  <td>{{ signed(remainder.value) }}</td><td>{{ percent(remainder.share, 1) }}</td><td />
                </tr>
                <tr class="total-row"><th scope="row">Total</th><td class="wide-only" /><td class="wide-only" /><td>{{ fmt(detail.value) }}</td><td>100%</td><td /></tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
      <div v-if="hasSide" class="tile broker-activity">
        <section v-if="tax" aria-labelledby="broker-tax-title">
          <div class="statement-head"><h2 id="broker-tax-title">{{ tax.label }}</h2><p class="label">{{ tax.year }} · YTD</p></div>
          <div class="tax-hero">
            <p class="number"><span>{{ fmt(tax.estimate) }}</span><span class="unit">{{ tax.currency }}</span></p>
            <p class="label">Estimate</p>
          </div>
          <table class="statement-table broker-taxes" :aria-label="`Quarterly schablon inputs in ${tax.currency}`">
            <thead><tr><th scope="col">Quarter</th><th scope="col">Opening</th><th scope="col">Deposits</th></tr></thead>
            <tbody>
              <tr v-for="quarter in tax.quarters" :key="quarter.label">
                <th scope="row">{{ quarter.label }}</th><td>{{ fmt(quarter.opening) }}</td><td>{{ fmt(quarter.deposits) }}</td>
              </tr>
            </tbody>
          </table>
          <dl class="tax-inputs">
            <dt>Schablon base</dt><dd class="mono">{{ money(tax.base, tax.currency) }}</dd>
            <template v-if="Number(tax.allowance) > 0"><dt>Tax-free allowance</dt><dd class="mono">−{{ money(tax.allowance, tax.currency) }}</dd></template>
            <dt>Rates</dt><dd class="mono">{{ percent(tax.schablonRate, 2) }} × {{ percent(tax.taxRate) }}</dd>
          </dl>
        </section>
        <section v-if="year" class="broker-year" aria-labelledby="broker-year-title">
          <div class="statement-head"><h2 id="broker-year-title">Past 12 months</h2><p class="label">{{ instanceCurrency() }}</p></div>
          <dl class="money-steps">
            <div><dt>{{ Number(year.opening) ? 'Value 12 months ago' : 'Held 12 months ago' }}</dt><dd>{{ Number(year.opening) ? fmt(year.opening) : 'Nothing' }}</dd></div>
            <div v-if="Number(year.paidIn)"><dt>Paid in</dt><dd>{{ signed(year.paidIn) }}</dd></div>
            <div v-if="Number(year.takenOut)"><dt>Taken out</dt><dd>{{ signed(-Number(year.takenOut)) }}</dd></div>
            <div v-if="year.growth !== null" :title="GROWTH_HELP">
              <dt>Growth</dt><dd class="delta" :data-direction="Number(year.growth) < 0 ? 'down' : 'up'">{{ signed(year.growth) }}</dd>
            </div>
            <div v-else title="No deposit or withdrawal is on record for this account, so the change is not split into money paid in and growth.">
              <dt>Change</dt><dd>{{ signed(yearChange) }}</dd>
            </div>
            <div class="money-total"><dt>Value now</dt><dd>{{ fmt(detail.value) }}</dd></div>
          </dl>
        </section>
        <section class="broker-flows" aria-labelledby="broker-flows-title">
          <div class="statement-head"><h2 id="broker-flows-title">Deposits and payouts</h2><p class="label">Latest · {{ instanceCurrency() }}</p></div>
          <MoneyFlows :flows="detail.flows" :omitted="detail.flowsOmitted" labelledby="broker-flows-title" empty="No deposits, withdrawals or dividends recorded." />
        </section>
      </div>
    </div>
  </main>
</template>
