<script setup lang="ts" generic="T extends string | number">
/** Unboxed toggle group. The pressed option is underlined. */
defineProps<{
  options: { value: T; label: string }[]
  label: string
}>()
const model = defineModel<T>({ required: true })
</script>

<template>
  <div class="segments" role="group" :aria-label="label">
    <button v-for="option in options" :key="option.value" type="button"
      :aria-pressed="option.value === model" @click="model = option.value">{{ option.label }}</button>
  </div>
</template>
