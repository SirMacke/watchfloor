<script setup lang="ts">
/** Outcome of the last action: a lamp and a few words. Announced politely to screen readers. */
defineProps<{ tone?: 'ok' | 'error' | 'stale' | null; text?: string | null }>()
</script>

<template>
  <span class="note" :class="tone" role="status" aria-live="polite">
    <template v-if="text"><i class="lamp" :class="tone === 'error' ? 'action' : tone" aria-hidden="true" />{{ text }}</template>
  </span>
</template>
