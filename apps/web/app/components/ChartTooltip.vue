<script setup lang="ts">
import type { TipAnchor } from '~/composables/usePlot'

/** Floating detail for the selected mark of a plot. Lives inside the plot element. */
const props = defineProps<{
  anchor: TipAnchor | null
  title?: string
  status?: string
  value?: string
}>()

const node = ref<HTMLElement | null>(null)
const position = ref<{ left: string; top: string } | null>(null)

async function place() {
  const anchor = props.anchor
  if (!anchor) return
  await nextTick()
  const tip = node.value, host = tip?.parentElement
  if (!tip || !host) return
  const box = host.getBoundingClientRect()
  const anchorX = box.left + anchor.x
  const anchorY = anchor.clientY ?? box.top + 38
  const left = anchorX > innerWidth / 2 ? anchorX - tip.offsetWidth - 14 : anchorX + 14
  const top = anchor.above ? anchorY - tip.offsetHeight - 12 : anchorY - 22
  const next = {
    left: Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8)) + 'px',
    top: Math.max(8, Math.min(top, innerHeight - tip.offsetHeight - 8)) + 'px',
  }
  // Assign only on change: this also runs after its own update.
  if (position.value?.left !== next.left || position.value?.top !== next.top) position.value = next
}
watch(() => props.anchor, (anchor) => {
  if (!anchor) position.value = null
  place()
}, { flush: 'post' })
onUpdated(place)
</script>

<template>
  <div v-if="anchor" ref="node" class="tooltip" role="status" :style="position ?? { visibility: 'hidden' }">
    <div class="tooltip-head">
      <span>{{ title }}</span>
      <span v-if="status">{{ status }}</span>
    </div>
    <strong v-if="value != null" class="tooltip-value">{{ value }}</strong>
    <slot />
  </div>
</template>
