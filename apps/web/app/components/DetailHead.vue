<script setup lang="ts">
import type { DetailStatus } from '#shared/types/dashboard'

/** Heading of an account detail page: breadcrumb, title and source status. */
defineProps<{
  title: string
  group: { label: string; anchor: string }
  status: DetailStatus
}>()
</script>

<template>
  <section class="detail-head" aria-labelledby="account-title">
    <div>
      <Breadcrumb :trail="[{ label: 'Accounts', to: '/accounts' }, { label: group.label, to: '/accounts#' + group.anchor }]" :current="title" />
      <h1 id="account-title">{{ title }}</h1>
    </div>
    <div class="detail-status" :class="status.tone">
      <p><i v-if="status.tone" class="lamp" aria-hidden="true" />{{ status.label }}</p>
      <time v-if="status.snapshot" class="mono" :datetime="status.snapshot">{{ snapshot(status.snapshot) }}</time>
      <span v-if="status.consent" class="mono consent" :title="`${status.consent.label} consent expires ${snapshotDate(status.consent.expires)}`">
        {{ status.consent.label }} · <time :datetime="status.consent.expires">{{ status.consent.daysLeft }} d</time> left
      </span>
    </div>
  </section>
</template>
