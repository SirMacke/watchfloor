<script setup lang="ts">
useHead({ titleTemplate: title => title ? `Watchfloor · ${title}` : 'Watchfloor' })
</script>

<template>
  <DotField />
  <!-- Navigation waits for the next page's data; the line shows the click was taken. -->
  <NuxtLoadingIndicator color="var(--ink)" error-color="var(--action)" :height="2" :throttle="120" />
  <TopBar />
  <NuxtPage />
</template>
