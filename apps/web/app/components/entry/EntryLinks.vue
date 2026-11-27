<script setup lang="ts">
/** One-word links to the entry screens; on the Data page and in every entry screen's heading. */
const LINKS = [
  { to: '/entry/accounts', label: 'Accounts' },
  { to: '/entry/value', label: 'Value' },
  { to: '/entry/import', label: 'Import' },
  { to: '/entry/close', label: 'Close' },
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
