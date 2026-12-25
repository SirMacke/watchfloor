<script setup lang="ts">
import type { P2PDetail } from '#shared/types/dashboard'

/**
 * A P2P account. Every one has its value over time, the interest of the last twelve months and its money in and
 * out. An account with loan-book statements adds balances by currency, maturity, status and the recovery of a
 * defaulted claim. A section is on the page only when there is data for it: an account followed by its value
 * alone gets a page of what is known, never tables of zeros (D-0037).
 */
const props = defineProps<{ detail: P2PDetail }>()

const TONES = { performing: 'var(--p2p)', late: 'var(--stale)', default: 'var(--action)' }
const MARKS = { 'default': 'var(--action)', 'recovered': 'var(--positive)', 'written-off': 'var(--quiet)' }
const P2P = [{ label: 'Value', color: 'var(--p2p)' }]

const book = computed(() => props.detail.book)
const hasInterest = computed(() => props.detail.interest.length > 0)
/** With a loan book the interest leads, as the figure that changes; without one the value history does. */
const interestLeads = computed(() => Boolean(book.value) && hasInterest.value)

const { ranges, range, months: shown, note } = useHistoryRange(() => props.detail.history, { empty: month => Number(month.value) === 0 })
const valueMarks = useMonthMarks(() => shown.value, month => Number(month.value))
const valueMonths = computed(() => shown.value.map(month => ({
  year: month.year, month: month.month, state: month.state, values: [Number(month.value)], ...(valueMarks.provisional(month) ? { provisional: true } : {}),
})))
const valueGuides = computed(() => niceScale(Math.max(1, ...valueMonths.value.map(month => month.values[0]!)), 4).marks)

const interestMarks = useMonthMarks(() => props.detail.interest, month => Number(month.values[0]))
const interestMonths = computed(() => props.detail.interest.map(month => ({
  year: month.year, month: month.month, state: month.state, values: month.values.map(value => Math.max(0, Number(value))),
  ...(interestMarks.provisional(month) ? { provisional: true } : {}),
  // A month that lost value (a write-down) has no column to draw: its detail gives the figure.
  ...(Number(month.values[0]) < 0 ? { rows: [['Value change', money(month.values[0]!)] as const] } : {}),
})))
const interestGuides = computed(() => niceScale(Math.max(1, ...interestMonths.value.map(month => month.values[0]!)), 3).marks)

/**
 * The balances have a column per currency the book holds, each in its own currency, and the total in the base currency. A book
 * in kronor alone is one column: its figures are the total.
 */
const split = computed(() => Boolean(book.value && book.value.currencies.some(currency => currency !== book.value!.base)))
const rates = computed(() => (book.value?.fx ?? []).map(fx => `${fx.pair} ${Number(fx.rate).toFixed(3)}`).join(' · '))
const longest = computed(() => Math.max(1, ...(book.value?.maturity ?? []).map(band => Number(band.value))))
const hasStates = computed(() => Boolean(book.value?.states.length))
const paidIn = computed(() => Number(props.detail.moved.paidIn))
const takenOut = computed(() => Number(props.detail.moved.takenOut))
</script>

<template>
  <main class="frame detail book p2p-detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <section class="tile summary" aria-label="Valuation">
      <div class="summary-value">
        <h2 class="label">{{ book ? 'Book value' : 'Value' }}</h2>
        <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
        <dl v-if="book" class="summary-notes">
          <div><dt>Liquid <small>· cash only</small></dt><dd>{{ money(book.liquid) }}</dd></div>
          <div v-if="book.overdue !== null"><dt>Overdue <small>· excluded</small></dt><dd>{{ money(book.overdue) }}</dd></div>
        </dl>
        <dl v-else class="summary-notes">
          <div v-if="hasInterest"><dt>Interest <small>· 12 months</small></dt><dd class="credit">{{ signed(detail.interestTotal) }} {{ instanceCurrency() }}</dd></div>
          <div v-if="paidIn"><dt>Paid in <small>· 12 months</small></dt><dd>{{ money(paidIn) }}</dd></div>
          <div v-if="takenOut"><dt>Taken out <small>· 12 months</small></dt><dd>{{ money(takenOut) }}</dd></div>
          <div v-if="detail.valuedAt"><dt>Latest value</dt><dd><time :datetime="detail.valuedAt">{{ shortDate(detail.valuedAt) }}</time></dd></div>
        </dl>
      </div>
      <div v-if="interestLeads" class="summary-chart">
        <div class="section-head"><h2>Interest received</h2><span class="meta">{{ detail.interestPeriod }}</span></div>
        <MonthlyColumns :months="interestMonths" :series="[{ label: 'Interest', color: 'var(--p2p)' }]" :guides="interestGuides" :status="interestMarks.status"
          :label="`Monthly interest received in ${instanceCurrency()}. Use the arrow keys to explore each month.`" />
        <div class="summary-foot">
          <SeriesKeys :state="interestMarks.key.value" color="var(--p2p)" label="Months in the chart" />
          <p class="period-total"><span>12M total</span><strong class="mono">{{ money(detail.interestTotal) }}</strong></p>
        </div>
      </div>
      <div v-else class="summary-chart">
        <div class="section-head">
          <h2>History</h2>
          <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
        </div>
        <MonthlyColumns :months="valueMonths" :series="P2P" :guides="valueGuides" :status="valueMarks.status"
          :label="`Month-end value in ${instanceCurrency()}. Arrow keys explore months. Escape closes details.`" />
        <div class="summary-foot">
          <SeriesKeys :state="valueMarks.key.value" color="var(--p2p)" label="Months in the chart" />
          <span v-if="note" class="mono class-note">{{ note }}</span>
        </div>
      </div>
    </section>
    <div class="book-grid">
      <section v-if="hasInterest && !interestLeads" class="book-chart" aria-labelledby="interest-heading">
        <div class="section-head"><h2 id="interest-heading">Interest received</h2><span class="meta">{{ detail.interestPeriod }}</span></div>
        <MonthlyColumns :months="interestMonths" :series="[{ label: 'Interest', color: 'var(--p2p)' }]" :guides="interestGuides" :status="interestMarks.status"
          :label="`Monthly interest received in ${instanceCurrency()}. Use the arrow keys to explore each month.`" />
        <div class="summary-foot">
          <SeriesKeys :state="interestMarks.key.value" color="var(--p2p)" label="Months in the chart" />
          <p class="period-total"><span>12M total</span><strong class="mono">{{ money(detail.interestTotal) }}</strong></p>
        </div>
      </section>
      <template v-if="book">
        <section aria-labelledby="balances-heading">
          <div class="section-head"><h2 id="balances-heading">Balances</h2><span v-if="split" class="meta balances-rates">{{ rates }}</span></div>
          <div class="statement-scroll">
            <table class="statement-table balances">
              <thead>
                <tr>
                  <th scope="col">Balance</th>
                  <template v-if="split"><th v-for="currency in book.currencies" :key="currency" scope="col">{{ currency }}</th></template>
                  <th scope="col">{{ split ? `Total · ${book.base}` : book.base }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in book.balances" :key="row.label" :class="{ 'total-row': row.isTotal }">
                  <th scope="row">{{ row.label }}</th>
                  <template v-if="split"><td v-for="(value, index) in row.amounts" :key="book.currencies[index]">{{ fmt(value) }}</td></template>
                  <td>{{ fmt(row.total) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section v-if="book.maturity.length" aria-labelledby="maturity-heading">
          <div class="section-head"><h2 id="maturity-heading">Maturity</h2><span class="meta">Performing · {{ instanceCurrency() }}</span></div>
          <dl class="ladder">
            <div v-for="band in book.maturity" :key="band.label">
              <dt>{{ band.label }}</dt>
              <dd class="maturity-amount">
                <i class="bar" :style="{ '--length': percent(Number(band.value) / longest, 2) }" /><span>{{ fmt(band.value) }}</span>
              </dd>
            </div>
          </dl>
        </section>
        <section v-if="hasStates" aria-labelledby="status-heading">
          <div class="section-head"><h2 id="status-heading">Status</h2><span class="meta">Outstanding · {{ instanceCurrency() }}</span></div>
          <div class="allocation-bar" aria-hidden="true">
            <i v-for="state in book.states" :key="state.label" :style="{ '--swatch': TONES[state.tone], 'flexGrow': Number(state.value) }" />
          </div>
          <dl class="status-list">
            <div v-for="state in book.states" :key="state.label">
              <dt><i class="swatch" :style="{ '--swatch': TONES[state.tone] }" />{{ state.label }}</dt>
              <dd>{{ fmt(state.value) }}</dd>
            </div>
          </dl>
          <p v-if="detail.recovery" class="recovered-cash"><span>Recovered <small>· in cash</small></span><strong>{{ fmt(detail.recovery.recovered) }}</strong></p>
        </section>
      </template>
      <section v-if="detail.recovery" aria-labelledby="recovery-heading">
        <div class="section-head"><h2 id="recovery-heading">Recovery</h2><span class="meta">{{ detail.recovery.claim }}</span></div>
        <ol class="timeline">
          <li v-for="step in detail.recovery.steps" :key="step.date + step.event">
            <time :datetime="step.date">{{ monthName({ year: Number(step.date.slice(0, 4)), month: Number(step.date.slice(5, 7)) }) }}</time>
            <b class="event" :style="{ '--mark': MARKS[step.tone] }">{{ step.event }}</b>
            <span class="amount">{{ step.signed ? signed(step.amount) : fmt(step.amount) }}</span>
          </li>
        </ol>
      </section>
      <section v-if="interestLeads" class="book-chart" aria-labelledby="value-heading">
        <div class="section-head">
          <h2 id="value-heading">Value history</h2>
          <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
        </div>
        <MonthlyColumns :months="valueMonths" :series="P2P" :guides="valueGuides" :status="valueMarks.status"
          :label="`Month-end value in ${instanceCurrency()}. Arrow keys explore months. Escape closes details.`" />
        <div class="summary-foot">
          <SeriesKeys :state="valueMarks.key.value" color="var(--p2p)" label="Months in the chart" />
          <span v-if="note" class="mono class-note">{{ note }}</span>
        </div>
      </section>
      <section v-if="detail.flows.length" class="book-flows" aria-labelledby="flows-heading">
        <div class="section-head"><h2 id="flows-heading">Money in and out</h2><span class="meta">{{ detail.flowsPeriod }} · {{ instanceCurrency() }}</span></div>
        <div class="statement-scroll">
          <MoneyFlows :flows="detail.flows" labelledby="flows-heading" />
        </div>
      </section>
    </div>
  </main>
</template>
