<script setup lang="ts">
/** Bordered surface that lets a little of the dot field through. */
withDefaults(defineProps<{ as?: string }>(), { as: 'section' })
</script>

<template>
  <component :is="as" class="tile"><slot /></component>
</template>
