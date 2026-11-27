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
      <h1>{{ missing ? 'Nothing here' : 'Something went wrong' }}</h1>
      <p>{{ missing ? 'That page or account does not exist.' : 'The page could not be loaded.' }}</p>
      <p><a href="/">Back to Overview</a></p>
    </div>
  </main>
</template>
