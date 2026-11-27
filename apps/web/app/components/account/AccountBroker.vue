<script setup lang="ts">
import type { BrokerDetail } from '#shared/types/dashboard'

/** Broker account (ISK): value history, holdings, schablon tax estimate and recent flows. */
const props = defineProps<{ detail: BrokerDetail }>()

const RANGES = [{ value: 12, label: '1Y' }, { value: 36, label: '3Y' }, { value: 60, label: '5Y' }]
const range = ref(36)
const months = computed(() => props.detail.history.slice(-range.value).map(month => ({
  year: month.year, month: month.month, state: month.state, values: [Number(month.value)],
  rows: [['Deposits', money(month.deposits)] as const],
})))
const tax = computed(() => props.detail.tax)
</script>

<template>
  <main class="frame detail broker">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" />
    <div class="broker-layout">
      <div class="broker-main">
        <section class="tile chart-tile broker-history" aria-labelledby="broker-value-title">
          <div class="chart-tile-head">
            <div>
              <h2 id="broker-value-title" class="label">Value</h2>
              <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
              <p class="change">
                <span class="delta" :data-direction="detail.yearChange < 0 ? 'down' : 'up'">{{ percent(detail.yearChange, 1, true) }}</span><span>12M</span>
              </p>
            </div>
            <SegmentBar v-model="range" class="ranges" :options="RANGES" label="History range" />
          </div>
          <div class="chart-subhead"><h3>History</h3><p class="mono broker-open-key"><i class="swatch" aria-hidden="true" />Open</p></div>
          <MonthlyColumns class="detail-plot" :months="months" :series="[{ label: 'Value', color: 'var(--broker)' }]" :tick="500000" outline-open
            label="Monthly ISK value in SEK. Use arrow keys to explore and Escape to dismiss." />
        </section>
        <section class="broker-holdings" aria-labelledby="holdings-title">
          <div class="statement-head"><h2 id="holdings-title">Holdings</h2><p class="label">SEK</p></div>
          <div class="statement-scroll" role="region" aria-labelledby="holdings-title" tabindex="0">
            <table class="statement-table">
              <thead>
                <tr><th scope="col">Holding</th><th scope="col">Units</th><th scope="col">Price</th><th scope="col">Value</th><th scope="col">Share</th><th scope="col">Return</th></tr>
              </thead>
              <tbody>
                <tr v-for="holding in detail.holdings" :key="holding.name">
                  <th scope="row">{{ holding.name }}<small v-if="holding.kind" class="position-kind">{{ holding.kind }}</small></th>
                  <td>{{ holding.units === null ? '—' : fmt(holding.units) }}</td>
                  <td>{{ holding.price === null ? '—' : decimal(holding.price) }}<small v-if="holding.currency" class="position-currency">{{ holding.currency }}</small></td>
                  <td class="position-value">{{ fmt(holding.value) }}</td>
                  <td>{{ percent(holding.share, 1) }}</td>
                  <td :class="{ delta: holding.change !== null }" :data-direction="holding.change !== null && holding.change < 0 ? 'down' : 'up'">
                    {{ holding.change === null ? '—' : percent(holding.change, 1, true) }}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr class="total-row"><th scope="row">Total</th><td /><td /><td>{{ fmt(detail.value) }}</td><td>100%</td><td /></tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
      <div class="tile broker-activity">
        <section aria-labelledby="broker-tax-title">
          <div class="statement-head"><h2 id="broker-tax-title">ISK tax</h2><p class="label">{{ tax.year }} · YTD</p></div>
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
            <dt>Allowance</dt><dd class="mono">{{ money(-Number(tax.allowance)) }}</dd>
            <dt>Rates</dt><dd class="mono">{{ percent(tax.schablonRate, 2) }} × {{ percent(tax.taxRate) }}</dd>
          </dl>
        </section>
        <section class="broker-flows" aria-labelledby="broker-flows-title">
          <div class="statement-head"><h2 id="broker-flows-title">Flows</h2><p class="label">SEK</p></div>
          <table class="statement-table" aria-labelledby="broker-flows-title">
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
