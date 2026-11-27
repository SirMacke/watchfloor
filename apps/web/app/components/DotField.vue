<script setup lang="ts">
/**
 * Background dot field (design/rev5/concept-rev5.md). The grid is fixed; only three
 * mask offsets move, along sine waves on a 240 s loop, updated twice a second so the
 * cost stays negligible. Hidden tabs pause in place. Reduced motion keeps the start positions.
 */
const field = ref<HTMLElement | null>(null)
const PERIOD = 240_000
const INTERVAL = 500
let stop = () => {}

onMounted(() => {
  const node = field.value!
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let elapsed = 0
  let startedAt: number | null = null
  let timer: ReturnType<typeof setInterval> | undefined

  function paint(time: number) {
    const angle = (time % PERIOD) / PERIOD * 2 * Math.PI
    const slow = Math.sin(angle), twice = Math.sin(2 * angle)
    const offsets = [[32 * slow, 18 * slow], [-30 * slow, 24 * twice], [20 * twice, -26 * slow]] as const
    offsets.forEach(([x, y], index) => {
      node.style.setProperty('--dot-x' + (index + 1), x.toFixed(2) + 'px')
      node.style.setProperty('--dot-y' + (index + 1), y.toFixed(2) + 'px')
    })
  }
  function sync() {
    if (startedAt !== null) {
      elapsed += performance.now() - startedAt
      startedAt = null
      clearInterval(timer)
    }
    if (motion.matches) {
      paint(0)
    } else if (!document.hidden) {
      const origin = startedAt = performance.now()
      paint(elapsed)
      timer = setInterval(() => paint(elapsed + performance.now() - origin), INTERVAL)
    }
  }
  document.addEventListener('visibilitychange', sync)
  motion.addEventListener('change', sync)
  sync()
  stop = () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', sync)
    motion.removeEventListener('change', sync)
  }
})
onBeforeUnmount(() => stop())
</script>

<template>
  <div ref="field" class="dot-field" aria-hidden="true" />
</template>
