<script setup lang="ts">
import type { MoneyFlow } from '#shared/types/dashboard'

/**
 * An account's latest deposits, withdrawals, interest and dividends, on a broker or a P2P page. Every row
 * moved money: movements with no amount are left out, and one line says how many there are (D-0037). An amount
 * under ten kronor keeps its decimals, so a small payout is not shown as 0.
 */
const props = withDefaults(defineProps<{
  flows: MoneyFlow[]
  /** Movements on record with a zero amount. */
  omitted?: number
  /** Names the table for assistive technology: the id of the section's heading. */
  labelledby: string
  empty?: string
}>(), { omitted: 0, empty: 'Nothing has moved in or out on record.' })
const figure = (value: string) => {
  const number = Number(value)
  return (number > 0 ? '+' : '') + (Math.abs(number) < 10 && !Number.isInteger(number) ? decimal(number) : fmt(number))
}
const omittedNote = computed(() => props.omitted === 1 ? '1 entry on record has no amount and is not listed.'
  : `${props.omitted} entries on record have no amount and are not listed.`)
</script>

<template>
  <p v-if="!flows.length" class="empty-line">{{ empty }}</p>
  <table v-else class="statement-table money-flows" :aria-labelledby="labelledby">
    <thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Detail</th><th scope="col">Amount</th></tr></thead>
    <tbody>
      <tr v-for="(flow, index) in flows" :key="index">
        <th scope="row"><time :datetime="flow.date">{{ shortDate(flow.date) }}</time></th><td>{{ flow.type }}</td><td>{{ flow.detail }}</td>
        <td :class="{ credit: Number(flow.amount) > 0 }">{{ figure(flow.amount) }}</td>
      </tr>
    </tbody>
  </table>
  <p v-if="omitted" class="flows-omitted">{{ omittedNote }}</p>
</template>
