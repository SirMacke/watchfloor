<script setup lang="ts">
import type { AccountDetail } from '#shared/types/dashboard'

/**
 * One account at `/accounts/<slug>`. The detail's `kind` selects the layout.
 *
 * Older addresses still arrive here and are sent on for good (301): an account id, a slug the account had
 * before it was renamed, and the class pages that used to live at `/accounts/<class>` (now `/assets/<class>`).
 * The API answers all of them and names the page's address in `path`.
 */
const route = useRoute()
const asked = computed(() => String(route.params.slug))
const { data, error } = await useFetch<AccountDetail>(() => '/api/accounts/' + encodeURIComponent(asked.value))
if (error.value || !data.value) {
  throw createError({ statusCode: error.value?.statusCode ?? 404, statusMessage: 'Account not found', fatal: true })
}
const detail = computed(() => data.value!)
if (movedTo(detail.value.path, '/accounts/' + asked.value)) {
  await navigateTo({ path: detail.value.path, query: route.query, hash: route.hash }, { redirectCode: 301, replace: true })
}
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
