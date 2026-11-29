<script setup lang="ts">
import type { ArchiveListResponse } from '#shared/types/imports'

/** Recent imports. The original file of each is kept encrypted and can be read again. */
defineProps<{ busy?: boolean }>()
const emit = defineEmits<{ reparse: [id: string] }>()
const { data } = await useFetch<ArchiveListResponse>('/api/imports/archive', { key: 'import-archive' })
const recent = computed(() => (data.value?.imports ?? []).slice(0, 6))
</script>

<template>
  <div v-if="recent.length" class="rows entry-narrow">
    <div class="entry-line rule"><h2>Earlier imports</h2><span class="micro">The original files are kept encrypted</span></div>
    <table class="entry-table" aria-label="Archived imports">
      <tbody>
        <tr v-for="f in recent" :key="f.id">
          <td>{{ f.label }}</td>
          <td class="muted mono">{{ f.createdAt.slice(0, 16).replace('T', ' ') }}</td>
          <td class="muted">{{ f.archived ? 'Original kept' : 'Original not kept' }}</td>
          <td class="num"><button v-if="f.archived" type="button" class="ghost" :disabled="busy" title="Read the saved file again, for example after an update that reads more from it" @click="emit('reparse', f.id)">Read again</button></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
