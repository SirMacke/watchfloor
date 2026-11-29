<script setup lang="ts">
/**
 * Label and value pairs inside a tooltip. A third entry keys the row to its mark: a CSS colour for a
 * filled square, or `outline` for a figure that has no mark of its own.
 */
defineProps<{ rows: (readonly [label: string, value: string, swatch?: string])[] }>()
</script>

<template>
  <dl class="mono">
    <template v-for="[label, value, swatch] in rows" :key="label">
      <dt>
        <i v-if="swatch" class="swatch" :class="{ 'swatch-outline': swatch === 'outline' }" aria-hidden="true"
          :style="swatch === 'outline' ? undefined : { '--swatch': swatch }" />{{ label }}
      </dt>
      <dd>{{ value }}</dd>
    </template>
  </dl>
</template>
