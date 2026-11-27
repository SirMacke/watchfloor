<script setup lang="ts">
/** Small trend line. `null` values break the line. The last point gets a dot. */
const props = defineProps<{ values: (number | null)[]; label: string }>()

const shape = computed(() => {
  const known = props.values.filter((value): value is number => value !== null)
  const lo = Math.min(...known), hi = Math.max(...known)
  const span = Math.max(1, props.values.length - 1)
  const point = (value: number, index: number) => [2 + index * 90 / span, hi === lo ? 10 : 16 - (value - lo) * 12 / (hi - lo)] as const
  const path = props.values.map((value, index) => value === null ? '' :
    (index === 0 || props.values[index - 1] === null ? 'M' : 'L') + point(value, index).join(' ')).join(' ')
  const last = props.values.at(-1)
  return { path, end: last == null ? null : point(last, props.values.length - 1) }
})
</script>

<template>
  <svg class="account-trend" viewBox="0 0 94 20" role="img" :aria-label="label">
    <title>{{ label }}</title>
    <path :d="shape.path" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"
      stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    <circle v-if="shape.end" :cx="shape.end[0]" :cy="shape.end[1]" r="1.7" fill="currentColor" />
  </svg>
</template>
