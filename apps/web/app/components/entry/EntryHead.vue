<script setup lang="ts">
/** Heading of an entry screen: Data breadcrumb, one-word title and the entry links. */
defineProps<{ title: string }>()
</script>

<template>
  <header class="detail-head">
    <div>
      <Breadcrumb :trail="[{ label: 'Data', to: '/data' }]" :current="title" />
      <h1>{{ title }}</h1>
    </div>
    <EntryLinks />
  </header>
</template>
