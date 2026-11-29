<script setup lang="ts">
/** Links to the entry screens, named by what one does there; on the Data page and in every entry screen's heading. */
const LINKS = [
  { to: '/entry/accounts', label: 'Accounts' },
  { to: '/entry/value', label: 'Enter value' },
  { to: '/entry/import', label: 'Import file' },
  { to: '/entry/close', label: 'Close month' },
  { to: '/entry/tags', label: 'Tags' },
]
const route = useRoute()
</script>

<template>
  <nav class="entry-nav" aria-label="Entry">
    <NuxtLink v-for="link in LINKS" :key="link.to" :to="link.to" :aria-current="route.path === link.to ? 'page' : undefined">{{ link.label }}</NuxtLink>
  </nav>
</template>

<style src="../../assets/entry.css"></style>
