<script setup lang="ts">
useHead({ titleTemplate: title => title ? `Watchfloor · ${title}` : 'Watchfloor' })
</script>

<template>
  <DotField />
  <TopBar />
  <NuxtPage />
</template>
