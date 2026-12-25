<script setup lang="ts">
import type { CompanyDetail } from '#shared/types/dashboard'

/** Wholly or partly owned company: equity bridge, monthly result and full statements. */
const props = defineProps<{ detail: CompanyDetail }>()

const bridgeRange = ref<'year' | 'life'>('year')
const statement = ref<'balance' | 'profit'>('balance')
const BOOKS = [{ value: 'balance' as const, label: 'Balance sheet' }, { value: 'profit' as const, label: 'Profit & loss' }]
const bridgeOptions = computed(() => [
  { value: 'year' as const, label: String(props.detail.year) }, { value: 'life' as const, label: 'Lifetime' },
])
const steps = computed(() => props.detail.bridge[bridgeRange.value].map(step => ({
  label: step.label, value: Number(step.amount), total: step.total,
})))
/** The books are in another currency than the instance: the charts then say which, as the headline is converted. */
const foreign = computed(() => props.detail.currency !== instanceCurrency())
const results = computed(() => props.detail.results.map(month => ({
  label: month.label, revenue: Number(month.revenue), costs: Number(month.costs), result: Number(month.result),
})))
</script>

<template>
  <main class="frame detail">
    <DetailHead :title="detail.title" :group="detail.group" :status="detail.status" :slug="detail.slug" />
    <div class="chart-pair">
      <section class="tile chart-tile" aria-labelledby="equity-title">
        <div class="chart-tile-head">
          <div>
            <h2 id="equity-title" class="label">Book equity</h2>
            <p class="number chart-number"><span>{{ fmt(detail.value) }}</span><span class="unit">{{ instanceCurrency() }}</span></p>
          </div>
          <SegmentBar v-model="bridgeRange" :options="bridgeOptions" label="Equity bridge period" />
        </div>
        <div class="chart-subhead">
          <h3>Equity bridge<template v-if="foreign"> · {{ detail.currency }}</template></h3>
          <p class="mono">{{ percent(detail.ownership) }} owned · {{ percent(detail.netShare, 1) }} of net worth</p>
        </div>
        <BridgeChart class="detail-plot" :steps="steps" :currency="detail.currency" label="Equity bridge" />
      </section>
      <section class="tile chart-tile" aria-labelledby="result-title">
        <div class="chart-tile-head">
          <div>
            <h2 id="result-title" class="label">Result · {{ detail.year }} YTD</h2>
            <p class="number chart-number"><span>{{ signed(detail.resultYtd) }}</span><span class="unit">{{ detail.currency }}</span></p>
          </div>
        </div>
        <div class="chart-subhead">
          <h3>Profit &amp; loss</h3>
          <div class="series-key" role="group" aria-label="Profit and loss series">
            <span><i class="swatch company-color" />Revenue</span>
            <span><i class="swatch cost-color" />Costs</span>
            <span><i class="result-key" />Result</span>
          </div>
        </div>
        <ResultColumns class="detail-plot" :periods="results" :currency="detail.currency" label="Monthly net result" />
      </section>
    </div>
    <section class="tile statements" aria-labelledby="books-title">
      <div class="statement-head">
        <h2 id="books-title">Statements</h2>
        <SegmentBar v-model="statement" :options="BOOKS" label="Statement type" />
        <span class="label">{{ detail.currency }} · {{ detail.year }}</span>
      </div>
      <StatementTable :key="statement" :name="statement" :corner="String(detail.year)" :columns="detail.columns"
        :rows="detail.statements[statement]"
        :label="statement === 'balance' ? 'Monthly balance sheet in ' + detail.currency : 'Monthly profit and loss in ' + detail.currency" />
    </section>
  </main>
</template>
