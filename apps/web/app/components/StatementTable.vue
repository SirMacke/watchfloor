<script setup lang="ts">
import type { StatementRow } from '#shared/types/dashboard'

/**
 * Period-by-column statement with expandable sections.
 * Sticky row labels, the wide minimum width and the shaded final column suit a
 * twelve-month statement; smaller tables turn them off with `compact`.
 */
const props = withDefaults(defineProps<{
  corner: string
  columns: string[]
  rows: StatementRow[]
  label: string
  compact?: boolean
  /** Prefix for disclosure ids, unique per table on the page. */
  name?: string
}>(), { name: 'statement' })

const open = ref(new Set<string>())
// Twelve months do not fit a phone: start at the latest one and show that more lies to the side.
const { scroller } = useScrollCue({ end: !props.compact })
const slug = (label: string) => props.name + '-' + label.toLowerCase().replaceAll(/[^a-z]+/g, '-')
function toggle(id: string) {
  const next = new Set(open.value)
  if (!next.delete(id)) next.add(id)
  open.value = next
}
const lines = computed(() => props.rows.flatMap((row) => {
  const id = slug(row.label)
  const expanded = open.value.has(id)
  return [
    { row, id, sub: false, expandable: !!row.children?.length, expanded },
    ...(expanded ? row.children!.map(child => ({ row: child, id: id + '-' + child.label, sub: true, expandable: false, expanded: false })) : []),
  ]
}))
</script>

<template>
  <div ref="scroller" class="statement-scroll scroll-cue" :class="{ 'sticky-first': !compact }" role="region" :aria-label="label" tabindex="0">
    <table class="statement-table" :class="{ 'statement-compact': compact }" :aria-label="label">
      <thead>
        <tr>
          <th scope="col">{{ corner }}</th>
          <th v-for="column in columns" :key="column" scope="col">{{ column }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="line in lines" :key="line.id" :class="{ 'total-row': line.row.total, 'sub-row': line.sub }">
          <th scope="row">
            <button v-if="line.expandable" :id="line.id" type="button" class="disclosure"
              :aria-expanded="line.expanded" @click="toggle(line.id)">{{ line.row.label }}</button>
            <template v-else>{{ line.row.label }}</template>
          </th>
          <td v-for="(value, index) in line.row.values" :key="index">{{ fmt(value) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
