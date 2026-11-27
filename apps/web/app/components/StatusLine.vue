<script setup lang="ts">
import type { Source } from '#shared/types/dashboard'

/** Unboxed footer line: source health counts and the last update time. */
const props = defineProps<{ sources: Source[]; updatedAt: string }>()

const groups = computed(() => ([
  ['ok', 'OK', props.sources.filter(source => source.state === 'ok' || source.state === 'manual')],
  ['stale', 'Stale', props.sources.filter(source => source.state === 'stale')],
  ['action', 'Action', props.sources.filter(source => source.state === 'action')],
] as const).map(([tone, label, items]) => ({ tone, label, count: items.length, names: items.map(item => item.name).join(', ') })))
</script>

<template>
  <section class="status-strip" aria-label="Data status">
    <div class="status-summary">
      <h2><NuxtLink to="/data">Sources</NuxtLink></h2>
      <ul class="statuses">
        <li v-for="group in groups" :key="group.tone" class="status-item" :class="group.tone" :title="group.names">
          <i class="lamp" aria-hidden="true" /><b class="mono">{{ group.count }}</b><span>{{ group.label }}</span>
        </li>
      </ul>
    </div>
    <div class="updated">
      <span class="label">Last updated</span>
      <time class="mono" :datetime="updatedAt">{{ snapshot(updatedAt) }}</time>
    </div>
  </section>
</template>
