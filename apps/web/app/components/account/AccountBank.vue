<script setup lang="ts">
import type { BankDetail } from '#shared/types/dashboard'

/** Bank roll-up: balance by currency pocket over time, current pockets and recent movements. */
const props = defineProps<{ detail: BankDetail }>()

const RANGES = [{ value: 12, label: '1Y' }, { value: 36, label: '3Y' }]
const range = ref(12)
const series = computed(() => props.detail.pockets.map(pocket => ({ label: pocket.currency, color: pocket.color })))
const months = computed(() => props.detail.history.slice(-range.value).map(month => ({
  year: month.year, month: month.month, state: month.state, values: month.values.map(Number),
})))
const guides = computed(() => {
  const peak = Math.max(1, ...months.value.map(month => month.values.reduce((sum, value) => sum + value, 0)))
  const step = Math.ceil(peak / 4 / 25000) * 25000
  return [0, 1, 2, 3, 4].map(index => index * step)
})
const native = (currency: string, value: string) => currency === 'SEK' ? fmt(value) : decimal(value)
</script>

<template>
  <main class="frame detail account-detail bank-detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" />
    <div class="detail-grid">
      <section class="tile chart-tile account-history" aria-labelledby="balance-title">
        <div class="chart-tile-head">
          <div>
            <h2 id="balance-title" class="label">Balance</h2>
            <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
          </div>
          <dl class="account-secondary">
            <dt class="label">Interest · YTD</dt>
            <dd class="number" :class="{ credit: Number(detail.interestYtd) > 0 }"><span>{{ signed(detail.interestYtd) }}</span><span class="unit">SEK</span></dd>
          </dl>
        </div>
        <div class="chart-subhead account-chart-controls">
          <h3>History</h3>
          <div class="series-key" aria-label="Currency series">
            <span v-for="key in series" :key="key.label"><i class="swatch" aria-hidden="true" :style="{ '--swatch': key.color }" />{{ key.label }}</span>
          </div>
          <SegmentBar v-model="range" class="ranges" :options="RANGES" label="History range" />
        </div>
        <MonthlyColumns class="account-plot" :months="months" :series="series" :guides="guides" cursor="line"
          :status="month => month.state === 'open' ? 'Held' : 'Closed'"
          label="Monthly balances by currency in SEK. Arrow keys explore months. Escape closes details." />
      </section>
      <section class="account-pockets" aria-labelledby="pockets-title">
        <div class="statement-head account-section-head">
          <h2 id="pockets-title">Pockets</h2>
          <span class="label">Held · <time :datetime="detail.heldAt">{{ dayOfMonth(detail.heldAt) }}</time></span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table pockets-table" aria-labelledby="pockets-title">
            <thead>
              <tr>
                <th scope="col">CCY</th><th scope="col">Native</th>
                <th scope="col" title="SEK per unit of native currency">FX</th><th scope="col">SEK</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="pocket in detail.pockets" :key="pocket.currency">
                <th scope="row">{{ pocket.currency }}</th>
                <td>{{ native(pocket.currency, pocket.native) }}</td>
                <td>{{ fxRate(pocket.fx) }}</td>
                <td>{{ fmt(pocket.sek) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr><th scope="row" colspan="3">Total</th><td>{{ fmt(detail.value) }}</td></tr>
            </tfoot>
          </table>
        </div>
      </section>
      <section class="account-movements" aria-labelledby="movements-title">
        <div class="statement-head account-section-head">
          <h2 id="movements-title">Movements</h2>
          <span class="label">{{ detail.movementsPeriod }}</span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table movements-table" aria-labelledby="movements-title" role="table">
            <thead>
              <tr>
                <th scope="col">Movement</th><th scope="col">Date</th><th class="text-cell" scope="col">Type</th>
                <th scope="col">Native</th><th scope="col">SEK</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              <tr v-for="(movement, index) in detail.movements" :key="index" role="row">
                <th scope="row" role="rowheader">{{ movement.name }}</th>
                <td role="cell"><time :datetime="movement.date">{{ shortDate(movement.date) }}</time></td>
                <td class="text-cell movement-type" role="cell" :data-transfer="movement.transfer ? '' : undefined"
                  :title="movement.transfer ? 'Own-account transfer' : undefined">{{ movement.type }}</td>
                <td class="native" role="cell">{{ (Number(movement.native) > 0 ? '+' : '') + native(movement.currency, movement.native) }} {{ movement.currency }}</td>
                <td role="cell">{{ signed(movement.sek) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </main>
</template>
