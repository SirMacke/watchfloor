<script setup lang="ts">
import type { BankDetail } from '#shared/types/dashboard'

/** One bank account or loan: balance over time (by currency when it holds several), what it holds now and its transactions. */
const props = defineProps<{ detail: BankDetail }>()

const { ranges, range, months: shown, note } = useHistoryRange(() => props.detail.history, { initial: 12 })
/** Only the currencies that held something in the months on screen. */
const kept = computed(() => props.detail.series.map((_, index) => index).filter(index => shown.value.some(month => Number(month.values[index]) !== 0)))
const series = computed(() => kept.value.map(index => props.detail.series[index]!))
const months = computed(() => shown.value.map(month => ({
  year: month.year, month: month.month, state: month.state, values: kept.value.map(index => Number(month.values[index])),
})))
const guides = computed(() => niceScale(Math.max(1, ...months.value.map(month => month.values.reduce((sum, value) => sum + value, 0))), 4).marks)
const native = (currency: string, value: string) => currency === 'SEK' ? fmt(value) : decimal(value)
const foreign = computed(() => props.detail.pockets.some(pocket => pocket.currency !== 'SEK'))
const foreignMoves = computed(() => props.detail.movements.some(movement => movement.currency !== 'SEK'))
</script>

<template>
  <main class="frame detail account-detail bank-detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :account-id="detail.accountId" />
    <div class="account-columns">
      <div>
        <section class="tile chart-tile account-history" aria-labelledby="balance-title">
          <div class="chart-tile-head">
            <div>
              <h2 id="balance-title" class="label">{{ detail.liability ? 'Owed' : 'Balance' }}</h2>
              <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
            </div>
            <dl v-if="!detail.liability && Number(detail.interestYtd)" class="account-secondary">
              <dt class="label">Interest · this year</dt>
              <dd class="number" :class="{ credit: Number(detail.interestYtd) > 0 }"><span>{{ signed(detail.interestYtd) }}</span><span class="unit">SEK</span></dd>
            </dl>
          </div>
          <div class="chart-subhead account-chart-controls">
            <h3>History</h3>
            <div v-if="series.length > 1" class="series-key" aria-label="Currencies in the chart">
              <span v-for="key in series" :key="key.label"><i class="swatch" aria-hidden="true" :style="{ '--swatch': key.color }" />{{ key.label }}</span>
            </div>
            <span v-if="note" class="mono class-note">{{ note }}</span>
            <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
          </div>
          <MonthlyColumns class="account-plot" :months="months" :series="series" :guides="guides" cursor="line"
            :status="month => month.state === 'open' ? 'Not closed' : 'Closed'"
            :label="`Month-end ${detail.liability ? 'debt' : 'balance'} in SEK. Arrow keys explore months. Escape closes details.`" />
        </section>
        <section class="account-movements" aria-labelledby="movements-title">
          <div class="statement-head account-section-head">
            <h2 id="movements-title">Transactions</h2>
            <span class="label">{{ detail.movementsPeriod }}</span>
          </div>
          <p v-if="!detail.movements.length" class="statement-scroll account-table-wrap account-empty">
            No transactions yet. They come from an imported statement: <NuxtLink class="quiet-link" to="/entry/import">Import file</NuxtLink>
          </p>
          <div v-else class="statement-scroll account-table-wrap">
            <table class="statement-table account-table movements-table" aria-labelledby="movements-title" role="table">
              <thead>
                <tr>
                  <th scope="col">Transaction</th><th scope="col">Date</th><th class="text-cell" scope="col">Type</th>
                  <th v-if="foreignMoves" scope="col">Amount</th><th scope="col">SEK</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                <tr v-for="(movement, index) in detail.movements" :key="index" role="row">
                  <th scope="row" role="rowheader" :title="movement.name">{{ movement.name }}</th>
                  <td role="cell"><time :datetime="movement.date">{{ shortDate(movement.date) }}</time></td>
                  <td class="text-cell movement-type" role="cell" :data-transfer="movement.transfer ? '' : undefined"
                    :title="movement.transfer ? 'Between your own accounts' : undefined">{{ movement.type }}</td>
                  <td v-if="foreignMoves" class="native" role="cell">{{ (Number(movement.native) > 0 ? '+' : '') + native(movement.currency, movement.native) }} {{ movement.currency }}</td>
                  <td role="cell">{{ signed(movement.sek) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <div>
        <section class="account-pockets" aria-labelledby="pockets-title">
          <div class="statement-head account-section-head">
            <h2 id="pockets-title">{{ detail.liability ? 'Owed now' : 'Held now' }}</h2>
            <span class="label">Latest value · <time :datetime="detail.heldAt">{{ shortDate(detail.heldAt) }}</time></span>
          </div>
          <p v-if="!detail.pockets.length" class="statement-scroll account-table-wrap account-empty">
            Nothing {{ detail.liability ? 'owed' : 'held' }} now.
          </p>
          <div v-else class="statement-scroll account-table-wrap">
            <table class="statement-table account-table pockets-table" aria-labelledby="pockets-title">
              <thead>
                <tr>
                  <th scope="col">Currency</th>
                  <template v-if="foreign"><th scope="col">Amount</th><th scope="col" title="SEK per unit of the currency">Rate</th></template>
                  <th scope="col">SEK</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="pocket in detail.pockets" :key="pocket.currency">
                  <th scope="row">{{ pocket.currency }}</th>
                  <template v-if="foreign">
                    <td>{{ native(pocket.currency, pocket.native) }}</td>
                    <td>{{ pocket.currency === 'SEK' ? '—' : fxRate(pocket.fx) }}</td>
                  </template>
                  <td>{{ fmt(pocket.sek) }}</td>
                </tr>
              </tbody>
              <tfoot v-if="detail.pockets.length > 1">
                <tr><th scope="row" :colspan="foreign ? 3 : 1">Total</th><td>{{ fmt(detail.value) }}</td></tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>
