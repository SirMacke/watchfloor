<script setup lang="ts">
/** One labelled row: plain label on the left, controls on the right, an optional line of help under the control. */
defineProps<{ label: string; invalid?: boolean; for?: string; hint?: string }>()
</script>

<template>
  <div class="field" :class="{ invalid }">
    <label v-if="$props.for" :for="$props.for">{{ label }}</label>
    <span v-else>{{ label }}</span>
    <div class="field-control">
      <slot />
      <span v-if="hint" class="field-hint">{{ hint }}</span>
    </div>
  </div>
</template>
