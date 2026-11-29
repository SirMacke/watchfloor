<script setup lang="ts">
import type { ClassDetail } from '#shared/types/dashboard'

/** An asset class at `/assets/<class>`: `cash`, `brokerage`, `companies`, `p2p`, `physical`, `crypto`, `liabilities`. */
const route = useRoute()
const { data, error } = await useFetch<ClassDetail>(() => '/api/assets/' + encodeURIComponent(String(route.params.class)))
if (error.value || !data.value) {
  throw createError({ statusCode: error.value?.statusCode ?? 404, statusMessage: 'Asset class not found', fatal: true })
}
const detail = computed(() => data.value!)
useHead({ title: () => detail.value.title })
</script>

<template>
  <AccountClass :detail="detail" />
</template>
