<script setup lang="ts">
defineProps<{
  label: string
  value: string
  unit?: string
  note?: string
  /** Exact figure behind a rounded value, shown on hover. */
  exact?: string
}>()
</script>

<template>
  <dl class="metric">
    <div class="metric-copy">
      <dt class="label">{{ label }}</dt>
      <dd class="number" :title="exact"><span>{{ value }}</span><span v-if="unit" class="unit">{{ unit }}</span></dd>
      <dd v-if="note" class="metric-note">{{ note }}</dd>
    </div>
  </dl>
</template>
