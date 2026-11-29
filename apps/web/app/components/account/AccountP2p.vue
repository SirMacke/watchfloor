<script setup lang="ts">
import type { P2PDetail } from '#shared/types/dashboard'

/** P2P loan book: book value, interest received, balances by currency, maturity, status and recovery. */
const props = defineProps<{ detail: P2PDetail }>()

const TONES = { performing: 'var(--p2p)', late: 'var(--stale)', default: 'var(--action)' }
const MARKS = { 'default': 'var(--action)', 'recovered': 'var(--positive)', 'written-off': 'var(--quiet)' }
const months = computed(() => props.detail.interest.map(month => ({
  year: month.year, month: month.month, state: month.state, values: month.values.map(Number),
})))
/** The EUR column shows only when something is held in EUR. */
const eur = computed(() => props.detail.balances.some(row => Number(row.eur) !== 0))
const longest = computed(() => Math.max(1, ...props.detail.maturity.map(band => Number(band.value))))
</script>

<template>
  <main class="frame detail book">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :account-id="detail.accountId" />
    <section class="tile summary" aria-label="Loan book valuation">
      <div class="summary-value">
        <h2 class="label">Book value</h2>
        <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">SEK</span></p>
        <dl class="summary-notes">
          <div><dt>Liquid <small>· cash only</small></dt><dd>{{ money(detail.liquid) }}</dd></div>
          <div><dt>Overdue <small>· excluded</small></dt><dd>{{ money(detail.overdue) }}</dd></div>
        </dl>
      </div>
      <div class="summary-chart">
        <div class="section-head"><h2>Interest received</h2><span class="meta">{{ detail.interestPeriod }}</span></div>
        <MonthlyColumns :months="months" :series="[{ label: 'Interest', color: 'var(--p2p)' }]" :tick="250"
          :status="month => month.state === 'open' ? 'Open' : ''"
          label="Monthly interest received in SEK. Use the arrow keys to explore each month." />
        <p class="period-total"><span>12M total</span><strong class="mono">{{ money(detail.interestTotal) }}</strong></p>
      </div>
    </section>
    <div class="book-grid">
      <section aria-labelledby="balances-heading">
        <div class="section-head"><h2 id="balances-heading">Balances</h2><span v-if="eur" class="meta">{{ detail.fx.pair }} {{ Number(detail.fx.rate).toFixed(3) }}</span></div>
        <div class="statement-scroll">
          <table class="statement-table balances">
            <thead><tr><th scope="col">Balance</th><template v-if="eur"><th scope="col">SEK</th><th scope="col">EUR</th></template><th scope="col">{{ eur ? 'Total · SEK' : 'SEK' }}</th></tr></thead>
            <tbody>
              <tr v-for="row in detail.balances" :key="row.label" :class="{ 'total-row': row.isTotal }">
                <th scope="row">{{ row.label }}</th><template v-if="eur"><td>{{ fmt(row.sek) }}</td><td>{{ fmt(row.eur) }}</td></template><td>{{ fmt(row.total) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby="maturity-heading">
        <div class="section-head"><h2 id="maturity-heading">Maturity</h2><span class="meta">Performing · SEK</span></div>
        <dl class="ladder">
          <div v-for="band in detail.maturity" :key="band.label">
            <dt>{{ band.label }}</dt>
            <dd class="maturity-amount">
              <i class="bar" :style="{ '--length': percent(Number(band.value) / longest, 2) }" /><span>{{ fmt(band.value) }}</span>
            </dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="status-heading">
        <div class="section-head"><h2 id="status-heading">Status</h2><span class="meta">Outstanding · SEK</span></div>
        <div class="allocation-bar" aria-hidden="true">
          <i v-for="state in detail.states" :key="state.label" :style="{ '--swatch': TONES[state.tone], 'flexGrow': Number(state.value) }" />
        </div>
        <dl class="status-list">
          <div v-for="state in detail.states" :key="state.label">
            <dt><i class="swatch" :style="{ '--swatch': TONES[state.tone] }" />{{ state.label }}</dt>
            <dd>{{ fmt(state.value) }}</dd>
          </div>
        </dl>
        <p class="recovered-cash"><span>Recovered <small>· in cash</small></span><strong>{{ fmt(detail.recovered) }}</strong></p>
      </section>
      <section aria-labelledby="recovery-heading">
        <div class="section-head"><h2 id="recovery-heading">Recovery</h2><span class="meta">{{ detail.claim }}</span></div>
        <ol class="timeline">
          <li v-for="step in detail.recovery" :key="step.date">
            <time :datetime="step.date">{{ monthName({ year: Number(step.date.slice(0, 4)), month: Number(step.date.slice(5, 7)) }) }}</time>
            <b class="event" :style="{ '--mark': MARKS[step.tone] }">{{ step.event }}</b>
            <span class="amount">{{ step.signed ? signed(step.amount) : fmt(step.amount) }}</span>
          </li>
        </ol>
      </section>
    </div>
  </main>
</template>
