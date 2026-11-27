<script setup lang="ts">
import type { ArchiveListResponse } from '#shared/types/imports'

/** Recent imports with their encrypted raw files; any archived one can be parsed again. */
defineProps<{ busy?: boolean }>()
const emit = defineEmits<{ reparse: [id: string] }>()
const { data } = await useFetch<ArchiveListResponse>('/api/imports/archive', { key: 'import-archive' })
const LABEL: Record<string, string> = {
  'generic-csv': 'CSV', 'sie4': 'SIE4', 'avanza-transactions': 'Avanza', 'savelend-transactions': 'SaveLend',
  'wise-statement': 'Wise', 'paypal-activity': 'PayPal', 'etoro-statement': 'eToro',
}
const recent = computed(() => (data.value?.imports ?? []).slice(0, 6))
</script>

<template>
  <div v-if="recent.length" class="rows">
    <div class="entry-line rule"><h2>Archive</h2><span class="micro">Encrypted originals</span></div>
    <table class="entry-table" aria-label="Archived imports">
      <tbody>
        <tr v-for="f in recent" :key="f.id">
          <td>{{ LABEL[f.parser] ?? f.parser }}</td>
          <td class="muted mono">{{ f.createdAt.slice(0, 16).replace('T', ' ') }}</td>
          <td class="muted mono">{{ f.archived ? 'key ' + f.keyVersion : 'not archived' }}</td>
          <td class="num"><button v-if="f.archived" type="button" class="ghost" :disabled="busy" @click="emit('reparse', f.id)">Re-parse</button></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
