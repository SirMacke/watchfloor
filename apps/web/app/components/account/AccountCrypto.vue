<script setup lang="ts">
import type { CryptoDetail } from '#shared/types/dashboard'

/**
 * Crypto portfolio: value by coin over time, holdings with custody breakdown, locations and movements. The
 * history is stacked by coin in the colours of the holdings table, as a broker account is by holding.
 */
const props = defineProps<{ detail: CryptoDetail }>()

const ICONS = {
  exchange: 'M3 8h16m-5-5 5 5-5 5M21 16H5m5-5-5 5 5 5',
  btc: 'M6 6h8a3.2 3.2 0 0 1 0 6H8m1-6v13m-3 0h9a3.5 3.5 0 0 0 0-7M10 3v3m4-3v3m-4 13v3m4-3v3',
  evm: 'm12 2 7 10-7 4-7-4 7-10Zm-7 13 7 7 7-7',
}
const STATUS = { ok: 'OK', stale: 'Stale', action: 'Action', manual: 'Manual' }
// Months before anything was held are not history.
const held = computed(() => props.detail.history.slice(Math.max(0, props.detail.history.findIndex(month => month.values.some(value => Number(value) !== 0)))))
const { ranges, range, months: shown } = useHistoryRange(() => held.value)
const { series, months, guides } = useStackedHistory(() => props.detail.series, () => shown.value, { guides: 3 })
const expanded = ref(new Set<string>())
function toggle(symbol: string) {
  const next = new Set(expanded.value)
  if (!next.delete(symbol)) next.add(symbol)
  expanded.value = next
}
</script>

<template>
  <main class="frame detail book">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <section class="tile summary" aria-label="Portfolio valuation">
      <div class="summary-value">
        <h2 class="label">Market value</h2>
        <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
        <div class="summary-notes">
          <p><span>Unrealised</span><strong class="delta" :data-direction="Number(detail.unrealised) < 0 ? 'down' : 'up'">{{ signed(detail.unrealised) }} SEK</strong></p>
        </div>
      </div>
      <div class="summary-chart">
        <div class="section-head">
          <h2>{{ detail.series.length > 1 ? 'History by coin' : 'History' }}</h2>
          <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
        </div>
        <MonthlyColumns :months="months" :series="series" :guides="guides" :status="month => month.state === 'open' ? 'Not closed' : ''"
          label="Month-end value in SEK, stacked by coin. Arrow keys explore months. Escape closes details." />
        <div class="series-key" aria-label="Coins in the chart">
          <span v-for="key in series" :key="key.label"><i class="swatch" aria-hidden="true" :style="{ '--swatch': key.color }" />{{ key.label }}</span>
          <span class="series-unit">SEK</span>
        </div>
      </div>
    </section>
    <div class="account-columns">
    <section class="ledger" aria-labelledby="holdings-heading">
      <div class="section-head"><h2 id="holdings-heading">Holdings</h2><span class="meta">SEK</span></div>
      <p class="phone-note">Price, average cost and unrealised result show on a wider screen.</p>
      <div class="statement-scroll" tabindex="0" role="region" aria-label="Holdings by coin">
        <table class="statement-table holdings">
          <thead>
            <tr><th scope="col">Coin</th><th scope="col">Units</th><th scope="col" class="wide-only">Price</th><th scope="col">Value</th><th scope="col">Share</th><th scope="col" class="wide-only">Avg. cost / unit</th><th scope="col" class="wide-only">Unrealised</th></tr>
          </thead>
          <tbody>
            <template v-for="coin in detail.holdings" :key="coin.symbol">
              <tr>
                <th scope="row">
                  <button type="button" class="disclosure coin-sym" :aria-expanded="expanded.has(coin.symbol)" @click="toggle(coin.symbol)">
                    <i class="swatch" aria-hidden="true" :style="{ '--swatch': coin.color }" /><span>{{ coin.symbol }}</span>
                  </button>
                  <span class="coin-name">{{ coin.name }}</span>
                </th>
                <td>{{ units(coin.units) }}</td><td class="wide-only">{{ fmt(coin.price) }}</td><td>{{ fmt(coin.value) }}</td>
                <td>{{ percent(coin.share) }}</td><td class="wide-only">{{ fmt(coin.averageCost) }}</td><td class="gain wide-only">{{ signed(coin.unrealised) }}</td>
              </tr>
              <template v-if="expanded.has(coin.symbol)">
                <tr v-for="place in coin.locations" :key="coin.symbol + place.name" class="sub-row">
                  <th scope="row">{{ place.name }}</th>
                  <td>{{ units(place.units) }}</td><td class="wide-only">{{ fmt(coin.price) }}</td><td>{{ fmt(place.value) }}</td>
                  <td>{{ percent(place.share) }}</td><td class="wide-only">—</td><td class="wide-only">—</td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>
      </div>
    </section>
    <div>
      <section aria-labelledby="locations-heading">
        <div class="section-head"><h2 id="locations-heading">Held at</h2><span class="meta">SEK</span></div>
        <ul class="entries">
          <li v-for="place in detail.locations" :key="place.name">
            <svg class="ident" viewBox="0 0 24 24" aria-hidden="true">
              <path :d="ICONS[place.icon]" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <div class="entry-label"><b>{{ place.name }}</b><small>{{ place.channel }}</small></div>
            <div class="entry-price">
              <span>{{ fmt(place.value) }}</span>
              <small class="fresh" :class="place.freshness"><i class="lamp" />{{ STATUS[place.freshness] }} · {{ place.age }}</small>
            </div>
          </li>
        </ul>
      </section>
      <section aria-labelledby="movements-heading">
        <div class="section-head"><h2 id="movements-heading">Transfers in and out</h2><span class="meta">{{ detail.movementsPeriod }}</span></div>
        <p v-if="!detail.movements.length" class="account-empty-line">None recorded.</p>
        <ul v-else class="entries">
          <li v-for="(movement, index) in detail.movements" :key="index">
            <span class="day">{{ movement.date }}</span>
            <div class="entry-label"><b>{{ movement.type }}</b><small>{{ movement.route }}</small></div>
            <span class="entry-price">{{ movement.quantity }}</span>
          </li>
        </ul>
      </section>
    </div>
    </div>
  </main>
</template>
