<script setup lang="ts">
import type { DetailStatus } from '#shared/types/dashboard'

/**
 * Heading of an account or class page: the way back, the title, where the figures come from and how fresh
 * they are. On the page of one account (`slug`) it also offers the two ways to update it.
 */
const props = defineProps<{
  title: string
  /** The class the page belongs to (`/assets/<anchor>`). Left out of the trail on the class page itself. */
  group: { label: string; anchor: string }
  status: DetailStatus
  /** The account's slug, on the page of one account. */
  slug?: string
  /** True on a class page: the trail is Accounts only. */
  root?: boolean
}>()
const trail = computed(() => [
  { label: 'Accounts', to: '/accounts' },
  ...(props.root ? [] : [{ label: props.group.label, to: '/assets/' + props.group.anchor }]),
])
</script>

<template>
  <section class="detail-head" aria-labelledby="account-title">
    <div>
      <Breadcrumb :trail="trail" />
      <h1 id="account-title">{{ title }}</h1>
    </div>
    <div class="detail-status" :class="status.tone">
      <p><i v-if="status.tone" class="lamp" aria-hidden="true" />{{ status.label }}</p>
      <time v-if="status.snapshot" class="mono" :datetime="status.snapshot" title="Latest data received">{{ snapshot(status.snapshot) }}</time>
      <span v-if="status.consent" class="mono consent" :title="`${status.consent.label} consent expires ${snapshotDate(status.consent.expires)}`">
        {{ status.consent.label }} · <time :datetime="status.consent.expires">{{ status.consent.daysLeft }} d</time> left
      </span>
      <span v-if="slug" class="detail-actions">
        <NuxtLink class="quiet-link" :to="{ path: '/entry/value', query: { account: slug } }">Enter value</NuxtLink>
        <NuxtLink class="quiet-link" to="/entry/import">Import file</NuxtLink>
      </span>
    </div>
  </section>
</template>
