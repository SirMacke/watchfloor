<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const missing = computed(() => props.error.statusCode === 404)
useHead({ title: () => missing.value ? 'Not found' : 'Error' })
</script>

<template>
  <DotField />
  <main class="frame page-state">
    <div>
      <p class="label mono">{{ error.statusCode }}</p>
      <h1>{{ missing ? 'Not found' : 'Unavailable' }}</h1>
      <p><a class="pill" href="/">Overview</a></p>
    </div>
  </main>
</template>
