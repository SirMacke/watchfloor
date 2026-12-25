<script setup lang="ts">
import type { PhysicalDetail } from '#shared/types/dashboard'

/** Physical assets: owned value against cost, the asset register, events and resale comps. */
const props = defineProps<{ detail: PhysicalDetail }>()

const RANGES = [{ value: 12, label: '1Y' }, { value: 60, label: 'All' }]
const range = ref(60)
const figure = (entry: { amount: string; signed?: boolean }) => entry.signed ? signed(entry.amount) : fmt(entry.amount)
const months = computed(() => props.detail.history.slice(-range.value).map(month => ({
  year: month.year, month: month.month, state: month.state, value: Number(month.value), reference: Number(month.cost),
  marked: month.events.length > 0,
  rows: [['Cost', money(month.cost, props.detail.registerCurrency)] as const, ...month.events.map(event => [event.type, figure(event) + ' ' + event.currency] as const)],
})))
const guides = computed(() => {
  const peak = Math.max(1, ...months.value.flatMap(month => [month.value, month.reference]))
  const step = Math.ceil(peak / 4 / 25000) * 25000
  return [0, 1, 2, 3, 4].map(index => index * step)
})
</script>

<template>
  <main class="frame detail account-detail physical-detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <div class="detail-grid" :class="{ 'no-events': !detail.events.length, 'no-comps': !detail.comps }">
      <section class="tile chart-tile account-history" aria-labelledby="value-title">
        <div class="chart-tile-head">
          <div>
            <h2 id="value-title" class="label">Value</h2>
            <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
          </div>
          <dl class="account-secondary">
            <dt class="label">Cost</dt>
            <dd class="number"><span>{{ fmt(detail.cost) }}</span><span class="unit">{{ detail.registerCurrency }}</span></dd>
          </dl>
        </div>
        <div class="chart-subhead account-chart-controls">
          <h3>History</h3>
          <div class="series-key" aria-label="Value series">
            <span><i class="series-line value-key" aria-hidden="true" />Value</span>
            <span><i class="series-line cost-key" aria-hidden="true" />Cost</span>
          </div>
          <SegmentBar v-model="range" class="ranges" :options="RANGES" label="History range" />
        </div>
        <LineArea class="account-plot" :months="months" :guides="guides" color="var(--physical)"
          :label="`Monthly owned value${detail.registerCurrency === instanceCurrency() ? '' : ' in ' + instanceCurrency()} and cost in ${detail.registerCurrency}. Arrow keys explore months. Escape closes details.`" />
      </section>
      <section class="asset-register" aria-labelledby="register-title">
        <div class="statement-head account-section-head">
          <h2 id="register-title">Register</h2>
          <span class="label">Owned · {{ detail.registerCurrency }}</span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table register-table" aria-labelledby="register-title" role="table">
            <thead>
              <tr>
                <th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Share</th><th scope="col">Bought</th>
                <th scope="col">Cost</th><th class="text-cell" scope="col">Method</th><th scope="col">Value</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              <tr v-for="asset in detail.register" :key="asset.name" role="row">
                <th scope="row" role="rowheader">{{ asset.name }}</th>
                <td class="qty" role="cell"><span class="field-label" aria-hidden="true">Qty</span>{{ asset.qty }}</td>
                <td class="share" role="cell" :title="asset.share < 1 ? 'Co-owned with a partner' : undefined">
                  <span class="field-label" aria-hidden="true">Share</span>{{ percent(asset.share) }}
                </td>
                <td class="bought" role="cell"><span class="field-label" aria-hidden="true">Bought</span><time :datetime="asset.bought">{{ shortDate(asset.bought) }}</time></td>
                <td class="owned-cost" role="cell"><span class="field-label" aria-hidden="true">Cost</span>{{ fmt(asset.cost) }}</td>
                <td class="method text-cell" role="cell">
                  <span class="field-label" aria-hidden="true">Method</span>
                  <a v-if="asset.evidence && detail.comps" class="evidence" href="#comps" :aria-label="detail.comps.label + ' resale comps'">{{ asset.method }}</a>
                  <template v-else>{{ asset.method }}</template>
                </td>
                <td role="cell"><span class="field-label" aria-hidden="true">Value</span>{{ fmt(asset.value) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section v-if="detail.events.length" class="account-events" aria-labelledby="events-title">
        <div class="statement-head account-section-head">
          <h2 id="events-title">Events</h2>
          <span class="label">Owned · {{ detail.registerCurrency }}</span>
        </div>
        <ol class="event-list">
          <li v-for="event in detail.events" :key="event.date + event.type">
            <time :datetime="event.date">{{ shortDate(event.date) }}</time>
            <i class="event-point" aria-hidden="true" />
            <div><strong class="event-title">{{ event.type }}</strong><span class="event-item">{{ event.item }}</span></div>
            <div class="event-amount">
              <span :class="event.tone">{{ figure(event) }}</span>
              <small v-if="event.gain" class="credit" :title="event.carrying ? 'Realised gain vs. ' + money(event.carrying, event.currency) + ' carrying value' : undefined">
                {{ signed(event.gain) }} gain
              </small>
            </div>
          </li>
        </ol>
      </section>
      <section v-if="detail.comps" id="comps" class="account-comps" aria-labelledby="comps-title" tabindex="-1">
        <div class="statement-head account-section-head">
          <h2 id="comps-title">Comps</h2>
          <span class="label">{{ detail.comps.label }}</span>
        </div>
        <div class="statement-scroll account-table-wrap">
          <table class="statement-table account-table comps-table" aria-labelledby="comps-title">
            <thead>
              <tr><th scope="col">Date</th><th class="text-cell" scope="col">Platform</th><th scope="col">Price</th></tr>
            </thead>
            <tbody>
              <tr v-for="comp in detail.comps.rows" :key="comp.date">
                <th scope="row"><time :datetime="comp.date">{{ shortDate(comp.date) }}</time></th>
                <td class="text-cell">{{ comp.platform }}</td>
                <td>{{ fmt(comp.price) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr><th scope="row" colspan="2">Median</th><td>{{ fmt(detail.comps.median) }}</td></tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  </main>
</template>
