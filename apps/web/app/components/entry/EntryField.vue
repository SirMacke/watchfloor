<script setup lang="ts">
/** One labelled row: short label on the left, controls on the right, hairline between rows. */
defineProps<{ label: string; invalid?: boolean; for?: string }>()
</script>

<template>
  <div class="field" :class="{ invalid }">
    <label v-if="$props.for" :for="$props.for">{{ label }}</label>
    <span v-else>{{ label }}</span>
    <div class="field-control"><slot /></div>
  </div>
</template>
