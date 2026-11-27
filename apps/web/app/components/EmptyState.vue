<script setup lang="ts">
/**
 * Shown where a page has nothing to draw yet: a ghost of the chart that will appear,
 * an optional two-word title and one or two actions. The first action is the main one.
 */
defineProps<{
  title?: string
  actions: { label: string; to: string }[]
}>()

// Rising columns with a slow ripple, the outline of a history that does not exist yet.
const COLUMNS = Array.from({ length: 42 }, (_, index) => {
  const progress = index / 41
  const height = 12 + 62 * progress ** 1.6 + 5 * Math.sin(index * 1.3) + 3 * Math.sin(index * .47)
  // Rounded so server and browser render the same attribute.
  return { x: Math.round((4 + index * 9.4) * 10) / 10, height: Math.max(6, Math.round(height)) }
})
</script>

<template>
  <div class="empty-state">
    <svg class="empty-ghost" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">
      <rect v-for="column in COLUMNS" :key="column.x" :x="column.x" :y="100 - column.height" width="6.2" :height="column.height" rx="1.2" />
    </svg>
    <div class="empty-copy">
      <p v-if="title" class="label">{{ title }}</p>
      <div class="empty-actions">
        <NuxtLink v-for="(action, index) in actions" :key="action.to" :to="action.to" class="pill" :class="{ 'pill-main': index === 0 }">
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>{{ action.label }}
        </NuxtLink>
      </div>
    </div>
  </div>
</template>
