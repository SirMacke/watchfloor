<script setup lang="ts">
/** One rail of key figures with dividers. Two by two below 640px. */
defineProps<{ label: string }>()
</script>

<template>
  <aside class="tile metrics" :aria-label="label"><slot /></aside>
</template>
