<script setup lang="ts">
/** Heading of an entry screen: the way back to Data, the title and the entry links. */
defineProps<{
  title: string
  /** One or two sentences saying what the screen is for. */
  help?: string
}>()
</script>

<template>
  <header class="detail-head">
    <div>
      <Breadcrumb :trail="[{ label: 'Data', to: '/data' }]" />
      <h1>{{ title }}</h1>
      <p v-if="help" class="entry-help">{{ help }}</p>
    </div>
    <EntryLinks />
  </header>
</template>
