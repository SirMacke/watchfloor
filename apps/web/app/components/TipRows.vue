<script setup lang="ts">
/** Label and value pairs inside a tooltip. */
defineProps<{ rows: (readonly [string, string])[] }>()
</script>

<template>
  <dl class="mono">
    <template v-for="[label, value] in rows" :key="label">
      <dt>{{ label }}</dt>
      <dd>{{ value }}</dd>
    </template>
  </dl>
</template>
