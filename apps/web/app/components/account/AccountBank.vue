<script setup lang="ts">
import type { BankDetail } from '#shared/types/dashboard'
import type { ColumnMonth } from '~/components/charts/MonthlyColumns.vue'

/**
 * One bank account or loan: balance over time (by currency when it holds several) and its transactions, with a
 * side column that sums the account up: interest, the change over a year, what its statements cover, what it
 * holds per currency when there is more than one, and money in and out month by month.
 */
const props = defineProps<{ detail: BankDetail }>()

const sumOf = (values: readonly (string | number)[]) => values.reduce<number>((sum, value) => sum + Number(value), 0)
const { ranges, range, months: shown, note } = useHistoryRange(() => props.detail.history, { initial: 12, empty: month => sumOf(month.values) === 0 })
/** Only the currencies that held something in the months on screen. */
const kept = computed(() => props.detail.series.map((_, index) => index).filter(index => shown.value.some(month => Number(month.values[index]) !== 0)))
const series = computed(() => kept.value.map(index => props.detail.series[index]!))
const marks = useMonthMarks(() => shown.value, month => sumOf(month.values))
/** The accrued part of a column and of the breakdown: a lighter step of the top currency's colour (`.column-cap`). */
const heldColor = computed(() => `color-mix(in srgb, ${series.value.at(-1)?.color ?? 'var(--cash)'} 50%, #fff)`)
const months = computed(() => shown.value.map((month) => {
  const values = kept.value.map(index => Number(month.values[index]))
  const part = Number(month.accrued ?? 0)
  return {
    year: month.year, month: month.month, state: month.state, values, ...(marks.provisional(month) ? { provisional: true } : {}),
    // Interest that is not paid out yet: the top of the column, and two lines in the month's detail.
    ...(part ? {
      cap: part,
      rows: [['Available', money(sumOf(values) - part)], ['Accrued', money(part), heldColor.value]] satisfies ColumnMonth['rows'],
    } : {}),
  }
}))
const accrued = computed(() => props.detail.accrued)
/** "31 Dec": the year is the one on screen. */
const paidOn = computed(() => accrued.value ? dayOfMonth(accrued.value.paidOn) : '')
const ACCRUED_HELP = 'Interest the bank has added up but not paid out. It counts in the value and in net worth, and cannot be withdrawn until it is paid.'
const guides = computed(() => niceScale(Math.max(1, ...months.value.map(month => sumOf(month.values))), 4).marks)
const native = (currency: string, value: string) => currency === instanceCurrency() ? fmt(value) : decimal(value)
const foreign = computed(() => props.detail.pockets.some(pocket => pocket.currency !== instanceCurrency()))
const foreignMoves = computed(() => props.detail.movements.some(movement => movement.currency !== instanceCurrency()))
/** One currency in kronor is the figure at the top of the page: the table per currency is for the accounts that hold more. */
const perCurrency = computed(() => foreign.value || props.detail.pockets.length > 1)

/** The change over twelve months. A loan that shrank was paid down. */
const yearChange = computed(() => props.detail.yearAgo === null ? null : Number(props.detail.value) - Number(props.detail.yearAgo))
const interestYear = computed(() => props.detail.history.at(-1)?.year ?? new Date(props.detail.heldAt).getUTCFullYear())
const dayMonth = (date: string) => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) })
const statements = computed(() => {
  const span = props.detail.statements
  if (!span) return null
  const from = dayMonth(span.from), to = dayMonth(span.to)
  return {
    span: monthKey(from) === monthKey(to) ? monthName(to) : `${monthName(from)} – ${monthName(to)}`,
    missing: span.missing === 1 ? '1 month missing' : span.missing ? `${span.missing} months missing` : '',
  }
})
/** Money in and out, newest month first like the transactions, and the sum of the twelve months. */
const moved = computed(() => [...props.detail.moved].reverse().map(month => ({
  ...month, paidIn: Number(month.paidIn), takenOut: Number(month.takenOut), net: Number(month.paidIn) - Number(month.takenOut),
})))
const movedTotal = computed(() => {
  const paidIn = sumOf(moved.value.map(month => month.paidIn)), takenOut = sumOf(moved.value.map(month => month.takenOut))
  return { paidIn, takenOut, net: paidIn - takenOut }
})
/**
 * The side column is there when it has something to say beyond the day of the latest value. An account that was
 * emptied or closed long ago has only its history: the chart then takes the width, and no box stands alone.
 */
const hasFacts = computed(() => Boolean((!props.detail.liability && Number(props.detail.interestYtd)) || accrued.value || props.detail.yearAgo !== null || statements.value))
const hasRail = computed(() => hasFacts.value || perCurrency.value || moved.value.length > 0)
/** An account that holds nothing and lists nothing is not asked for a statement. */
const showMovements = computed(() => props.detail.movements.length > 0 || Number(props.detail.value) !== 0)
</script>

<template>
  <main class="frame detail account-detail bank-detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <div class="account-columns" :class="{ 'is-single': !hasRail }">
      <div>
        <section class="tile chart-tile account-history" aria-labelledby="balance-title">
          <div class="chart-tile-head">
            <div>
              <h2 id="balance-title" class="label">{{ detail.liability ? 'Owed' : accrued ? 'Value' : 'Balance' }}</h2>
              <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
              <dl v-if="accrued" class="value-parts" aria-label="What the value is made of">
                <div>
                  <dt>Available</dt>
                  <dd><b class="mono">{{ fmt(accrued.available) }}</b> {{ instanceCurrency() }}</dd>
                </div>
                <div :title="ACCRUED_HELP">
                  <dt><i class="swatch" aria-hidden="true" :style="{ '--swatch': heldColor }" />Accrued interest</dt>
                  <dd><b class="mono">{{ fmt(accrued.amount) }}</b> {{ instanceCurrency() }}<span class="value-parts-note">paid <time :datetime="accrued.paidOn">{{ paidOn }}</time></span></dd>
                </div>
              </dl>
            </div>
          </div>
          <div class="chart-subhead account-chart-controls">
            <h3>History</h3>
            <SeriesKeys :series="series.length > 1 ? series : []" :state="marks.key.value" :color="series.length > 1 ? undefined : series[0]?.color"
              :label="series.length > 1 ? 'Currencies in the chart' : 'Months in the chart'" />
            <span v-if="note" class="mono class-note">{{ note }}</span>
            <SegmentBar v-if="ranges.length > 1" v-model="range" class="ranges" :options="ranges" label="History range" />
          </div>
          <MonthlyColumns class="account-plot" :months="months" :series="series" :guides="guides" cursor="line" :status="marks.status"
            :label="`Month-end ${detail.liability ? 'debt' : 'balance'} in ${instanceCurrency()}. Arrow keys explore months. Escape closes details.`" />
        </section>
        <section v-if="showMovements" class="account-movements" aria-labelledby="movements-title">
          <div class="statement-head account-section-head">
            <h2 id="movements-title">Transactions</h2>
            <span v-if="detail.movements.length" class="label">{{ detail.movementsPeriod }}</span>
          </div>
          <p v-if="!detail.movements.length" class="statement-scroll account-table-wrap account-empty">
            No transactions yet. They come from an imported statement: <NuxtLink class="quiet-link" to="/entry/import">Import file</NuxtLink>
          </p>
          <div v-else class="statement-scroll account-table-wrap">
            <table class="statement-table account-table movements-table" aria-labelledby="movements-title" role="table">
              <thead>
                <tr>
                  <th scope="col">Transaction</th><th scope="col">Date</th><th class="text-cell" scope="col">Type</th>
                  <th v-if="foreignMoves" scope="col">Amount</th><th scope="col">{{ instanceCurrency() }}</th>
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
      <div v-if="hasRail" class="account-rail">
        <section class="account-summary" aria-labelledby="summary-title">
          <div class="statement-head account-section-head">
            <h2 id="summary-title">Summary</h2>
            <span class="label">{{ instanceCurrency() }}</span>
          </div>
          <dl class="account-facts">
            <div v-if="!detail.liability && Number(detail.interestYtd)">
              <dt>Interest paid <small>{{ interestYear }}</small></dt>
              <dd class="mono" :class="{ credit: Number(detail.interestYtd) > 0 }">{{ signed(detail.interestYtd) }}</dd>
            </div>
            <div v-if="accrued" class="fact-accrued" :title="ACCRUED_HELP">
              <dt>Accrued interest <small>paid <time :datetime="accrued.paidOn">{{ paidOn }}</time></small></dt>
              <dd class="mono">{{ fmt(accrued.amount) }}</dd>
            </div>
            <template v-if="detail.yearAgo !== null && yearChange !== null">
              <div>
                <dt>{{ detail.liability ? 'Owed 12 months ago' : '12 months ago' }}</dt>
                <dd class="mono">{{ fmt(detail.yearAgo) }}</dd>
              </div>
              <div>
                <dt>{{ detail.liability ? (yearChange > 0 ? 'Borrowed since' : 'Paid down since') : 'Change since' }}</dt>
                <dd v-if="detail.liability" class="mono">{{ fmt(Math.abs(yearChange)) }}</dd>
                <dd v-else class="mono delta" :data-direction="yearChange < 0 ? 'down' : 'up'">{{ signed(yearChange) }}</dd>
              </div>
            </template>
            <div v-if="statements" title="The months whose transactions are listed completely by an imported statement">
              <dt>Statements <small v-if="statements.missing" class="fact-warning">{{ statements.missing }}</small></dt>
              <dd>{{ statements.span }}</dd>
            </div>
            <div>
              <dt>Latest value</dt>
              <dd><time :datetime="detail.heldAt">{{ shortDate(detail.heldAt) }}</time></dd>
            </div>
          </dl>
        </section>
        <section v-if="perCurrency" class="account-pockets" aria-labelledby="pockets-title">
          <div class="statement-head account-section-head">
            <h2 id="pockets-title">{{ detail.liability ? 'Owed now' : 'Held now' }}</h2>
            <span class="label">By currency</span>
          </div>
          <div class="statement-scroll account-table-wrap">
            <table class="statement-table account-table pockets-table" aria-labelledby="pockets-title">
              <thead>
                <tr>
                  <th scope="col">Currency</th>
                  <template v-if="foreign"><th scope="col">Amount</th><th scope="col" :title="`${instanceCurrency()} per unit of the currency`">Rate</th></template>
                  <th scope="col">{{ instanceCurrency() }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="pocket in detail.pockets" :key="pocket.currency">
                  <th scope="row"><i class="swatch pocket-swatch" aria-hidden="true" :style="{ '--swatch': pocket.color }" />{{ pocket.currency }}</th>
                  <template v-if="foreign">
                    <td>{{ native(pocket.currency, pocket.native) }}</td>
                    <td>{{ pocket.currency === instanceCurrency() ? '—' : fxRate(pocket.fx) }}</td>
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
        <section v-if="moved.length" class="account-moved" aria-labelledby="moved-title">
          <div class="statement-head account-section-head">
            <h2 id="moved-title">{{ detail.liability ? 'Borrowed and paid' : 'In and out' }}</h2>
            <span class="label">By month · {{ instanceCurrency() }}</span>
          </div>
          <div class="statement-scroll account-table-wrap">
            <table class="statement-table account-table moved-table" aria-labelledby="moved-title">
              <thead>
                <tr><th scope="col">Month</th><th scope="col">{{ detail.liability ? 'Borrowed' : 'In' }}</th><th scope="col">{{ detail.liability ? 'Paid' : 'Out' }}</th><th scope="col">Net</th></tr>
              </thead>
              <tbody>
                <tr v-for="month in moved" :key="monthKey(month)">
                  <th scope="row">{{ monthName(month) }}</th>
                  <td :class="{ credit: !detail.liability && month.paidIn }">{{ month.paidIn ? fmt(month.paidIn) : '—' }}</td><td>{{ month.takenOut ? fmt(month.takenOut) : '—' }}</td>
                  <td>{{ month.net ? signed(month.net) : '—' }}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr><th scope="row">12 months</th><td>{{ fmt(movedTotal.paidIn) }}</td><td>{{ fmt(movedTotal.takenOut) }}</td><td>{{ signed(movedTotal.net) }}</td></tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>
