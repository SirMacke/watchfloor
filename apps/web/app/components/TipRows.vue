<script setup lang="ts">
/**
 * Label and value pairs inside a tooltip. A third entry keys the row to its mark: a CSS colour for a
 * filled square, or `outline` for a figure that has no mark of its own. `active` names the row the pointer
 * is on; it is set in full ink.
 */
defineProps<{ rows: (readonly [label: string, value: string, swatch?: string])[]; active?: string }>()
</script>

<template>
  <dl class="mono">
    <template v-for="[label, value, swatch] in rows" :key="label">
      <dt :class="{ 'is-active': active === label }">
        <i v-if="swatch" class="swatch" :class="{ 'swatch-outline': swatch === 'outline' }" aria-hidden="true"
          :style="swatch === 'outline' ? undefined : { '--swatch': swatch }" />{{ label }}
      </dt>
      <dd :class="{ 'is-active': active === label }">{{ value }}</dd>
    </template>
  </dl>
</template>
