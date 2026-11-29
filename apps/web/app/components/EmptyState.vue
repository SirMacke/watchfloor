<script setup lang="ts">
/**
 * Shown where a page has nothing to draw yet: a ghost of the chart that will appear, a short title,
 * one plain sentence saying what fills the page, and one or two actions. The first action is the main one.
 * The default slot replaces title, sentence and actions (the first-run guide on Overview).
 */
defineProps<{
  title?: string
  text?: string
  /** `plain` drops the plus sign for an action that adds nothing (closing a month). */
  actions?: { label: string; to: string; plain?: boolean }[]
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
    <div class="empty-copy" :class="{ 'empty-guide': $slots.default }">
      <slot>
        <p v-if="title" class="empty-title">{{ title }}</p>
        <p v-if="text" class="empty-text">{{ text }}</p>
        <div v-if="actions?.length" class="empty-actions">
          <NuxtLink v-for="(action, index) in actions" :key="action.to" :to="action.to" class="pill" :class="{ 'pill-main': index === 0, 'pill-plain': action.plain }">
            <svg v-if="!action.plain" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>{{ action.label }}
          </NuxtLink>
        </div>
      </slot>
    </div>
  </div>
</template>
