<script setup lang="ts">
import type { TipAnchor } from '~/composables/usePlot'

/**
 * Detail for the selected mark of a plot. Lives inside the plot element. With a mouse or the keyboard it
 * floats beside the mark. Selected by a finger it is docked instead: across the edge of the screen that is
 * farther from the plot, so neither the finger nor the detail covers the mark, and it does not jump about
 * while the finger walks the months.
 */
const props = defineProps<{
  anchor: TipAnchor | null
  title?: string
  status?: string
  value?: string
}>()

const node = ref<HTMLElement | null>(null)
const position = ref<Record<string, string> | null>(null)
const docked = computed(() => Boolean(props.anchor?.touch))

async function place() {
  const anchor = props.anchor
  if (!anchor) return
  await nextTick()
  const tip = node.value, host = tip?.parentElement
  if (!tip || !host) return
  const box = host.getBoundingClientRect()
  let next: Record<string, string>
  if (anchor.touch) {
    // The side with more room outside the plot; once docked it stays there until the detail is dismissed.
    const side = position.value?.dock ?? (box.top > innerHeight - box.bottom ? 'top' : 'bottom')
    next = { dock: side, [side]: '8px' }
  } else {
    const anchorX = box.left + anchor.x
    const anchorY = anchor.clientY ?? box.top + 38
    const left = anchorX > innerWidth / 2 ? anchorX - tip.offsetWidth - 14 : anchorX + 14
    const top = anchor.above ? anchorY - tip.offsetHeight - 12 : anchorY - 22
    next = {
      left: Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8)) + 'px',
      top: Math.max(8, Math.min(top, innerHeight - tip.offsetHeight - 8)) + 'px',
    }
  }
  // Assign only on change: this also runs after its own update.
  if (JSON.stringify(position.value) !== JSON.stringify(next)) position.value = next
}
watch(() => props.anchor, (anchor) => {
  if (!anchor) position.value = null
  place()
}, { flush: 'post' })
onUpdated(place)
const style = computed(() => {
  if (!position.value) return { visibility: 'hidden' as const }
  const { dock: _dock, ...box } = position.value
  return box
})
</script>

<template>
  <div v-if="anchor" ref="node" class="tooltip" :class="{ 'is-docked': docked }" role="status" :style="style">
    <div class="tooltip-head">
      <span>{{ title }}</span>
      <span v-if="status">{{ status }}</span>
    </div>
    <strong v-if="value != null" class="tooltip-value">{{ value }}</strong>
    <slot />
  </div>
</template>
