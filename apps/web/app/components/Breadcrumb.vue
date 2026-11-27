<script setup lang="ts">
/** Trail of links ending in the current page. */
defineProps<{ trail: { label: string; to: string }[]; current: string }>()
</script>

<template>
  <nav class="breadcrumb" aria-label="Breadcrumb">
    <ol>
      <li v-for="step in trail" :key="step.to">
        <NuxtLink :to="step.to">{{ step.label }}</NuxtLink><span class="separator" aria-hidden="true">/</span>
      </li>
      <li><span aria-current="page">{{ current }}</span></li>
    </ol>
  </nav>
</template>
