<script setup lang="ts">
import type { PlanningResponse } from '#shared/types/dashboard'

useHead({ title: 'Planning' })
// 404 until a plan and a closed month exist: that is the empty state, not an error.
const { data, error } = await useFetch<PlanningResponse>('/api/planning')
if (!data.value && error.value?.statusCode !== 404) {
  throw createError({ statusCode: 503, statusMessage: 'Planning unavailable', fatal: true })
}
</script>

<template>
  <PlanningBoard v-if="data" :plan="data" />
  <main v-else class="frame detail workspace">
    <header class="detail-head"><h1>Planning</h1></header>
    <section class="tile empty-tile" aria-label="Planning">
      <EmptyState title="No close" :actions="[{ label: 'Close', to: '/entry/close' }, { label: 'Import', to: '/entry/import' }]" />
    </section>
  </main>
</template>
