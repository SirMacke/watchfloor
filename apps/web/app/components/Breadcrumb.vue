<script setup lang="ts">
/** The pages above this one. The page itself is named once, by the title that follows. */
defineProps<{ trail: { label: string; to: string }[] }>()
</script>

<template>
  <nav class="breadcrumb" aria-label="Breadcrumb">
    <ol>
      <li v-for="(step, index) in trail" :key="step.to">
        <span v-if="index" class="separator" aria-hidden="true">/</span><NuxtLink :to="step.to">{{ step.label }}</NuxtLink>
      </li>
    </ol>
  </nav>
</template>
