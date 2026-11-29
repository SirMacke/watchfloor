import type { Ref } from 'vue'

export interface TipAnchor {
  /** Horizontal position inside the plot, in pixels. */
  x: number
  clientY?: number
  above?: boolean
}

interface PlotOptions {
  /** Number of selectable marks (months, years). */
  count: () => number
  /** Centre x of a mark, used to place the cursor and tooltip. */
  center: (index: number) => number
  /** Mark selected by the first arrow key press. Defaults to the last one. */
  start?: () => number
}

/**
 * Shared behaviour of every interactive plot: measured size, one selected mark,
 * pointer and keyboard exploration (arrows, Home, End, Escape) and tooltip anchoring.
 * Bind `host` as the plot's template ref and spread `listeners` on it.
 */
export function usePlot(options: PlotOptions) {
  const host = ref<HTMLElement | null>(null) as Ref<HTMLElement | null>
  const width = ref(0)
  const height = ref(0)
  const selected = ref<number | null>(null)
  const anchor = ref<TipAnchor | null>(null)

  function dismiss() {
    selected.value = null
    anchor.value = null
  }
  function select(index: number, event?: PointerEvent | MouseEvent, above = false) {
    const count = options.count()
    if (!count) return
    const next = Math.max(0, Math.min(count - 1, index))
    selected.value = next
    anchor.value = { x: options.center(next), clientY: event?.clientY, above }
  }
  /** Pointer handlers for a mark's hit area. Touch selects on tap only. */
  function hit(index: number, above = false) {
    return {
      pointermove: (event: PointerEvent) => { if (event.pointerType !== 'touch') select(index, event, above) },
      click: (event: MouseEvent) => select(index, event, above),
    }
  }
  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') return dismiss()
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const last = options.count() - 1
    const from = selected.value ?? options.start?.() ?? last
    const moved = selected.value === null ? from : from + (event.key === 'ArrowLeft' ? -1 : 1)
    select(event.key === 'Home' ? 0 : event.key === 'End' ? last : moved)
  }
  function onPointerleave(event: PointerEvent) {
    if (event.pointerType !== 'touch') dismiss()
  }
  function onOutside(event: PointerEvent) {
    if (host.value && !host.value.contains(event.target as Node)) dismiss()
  }

  let observer: ResizeObserver | undefined
  onMounted(() => {
    const element = host.value
    if (!element) return
    const measure = () => {
      // A new width moves every mark, so the detail no longer points at one. A new height alone does not.
      if (element.clientWidth !== width.value) dismiss()
      width.value = element.clientWidth
      height.value = element.clientHeight
    }
    observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    document.addEventListener('pointerdown', onOutside)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    document.removeEventListener('pointerdown', onOutside)
  })

  const ready = computed(() => width.value > 0 && height.value > 0)
  const viewBox = computed(() => `0 0 ${width.value} ${height.value}`)
  const listeners = { keydown: onKeydown, pointerleave: onPointerleave, blur: dismiss }
  return { host, width, height, ready, viewBox, selected, anchor, select, hit, dismiss, listeners }
}
