<script setup lang="ts">
import type { AccountDetail } from '#shared/types/dashboard'

/** One route for every class and account. The detail's `kind` selects the layout. */
const route = useRoute()
const { data, error } = await useFetch<AccountDetail>(() => '/api/accounts/' + encodeURIComponent(String(route.params.id)))
if (error.value || !data.value) {
  throw createError({ statusCode: error.value?.statusCode ?? 404, statusMessage: 'Account not found', fatal: true })
}
const detail = computed(() => data.value!)
useHead({ title: () => detail.value.title })
</script>

<template>
  <AccountClass v-if="detail.kind === 'class'" :detail="detail" />
  <AccountBroker v-else-if="detail.kind === 'broker'" :detail="detail" />
  <AccountCrypto v-else-if="detail.kind === 'crypto'" :detail="detail" />
  <AccountP2p v-else-if="detail.kind === 'p2p'" :detail="detail" />
  <AccountPhysical v-else-if="detail.kind === 'physical'" :detail="detail" />
  <AccountBank v-else-if="detail.kind === 'bank'" :detail="detail" />
  <AccountCompany v-else :detail="detail" />
</template>
