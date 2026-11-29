import type { Ref } from 'vue'

export interface TipAnchor {
  /** Horizontal position inside the plot, in pixels. */
  x: number
  clientY?: number
  above?: boolean
  /** Selected by a finger: the detail is docked away from the plot instead of floating at the mark. */
  touch?: boolean
}

interface PlotOptions {
  /** Number of selectable marks (months, years). */
  count: () => number
  /** Centre x of a mark, used to place the cursor and tooltip. */
  center: (index: number) => number
  /** Mark selected by the first arrow key press. Defaults to the last one. */
  start?: () => number
  /** Called when a sideways drag of a finger moves the selection to another mark. */
  scrubbed?: (index: number) => void
}

/** A sideways drag starts walking the marks once the finger has moved this far, and more across than along. */
const SCRUB_START = 8

/**
 * Shared behaviour of every interactive plot: measured size, one selected mark,
 * pointer and keyboard exploration (arrows, Home, End, Escape) and tooltip anchoring.
 * Bind `host` as the plot's template ref and spread `listeners` on it.
 *
 * Touch: a tap selects the mark under the finger and a sideways drag walks the marks, whichever hit area the
 * drag began on (floor.css gives the plot `touch-action: pan-y`, so up and down still scrolls the page).
 */
export function usePlot(options: PlotOptions) {
  const host = ref<HTMLElement | null>(null) as Ref<HTMLElement | null>
  const width = ref(0)
  const height = ref(0)
  const selected = ref<number | null>(null)
  const anchor = ref<TipAnchor | null>(null)
  /** Kind of the pointer that last went down on the plot. A click does not say everywhere what made it. */
  let pointer = ''
  let drag: { id: number; x: number; y: number; walking: boolean } | null = null

  function dismiss() {
    selected.value = null
    anchor.value = null
  }
  /** True when a pointer or mouse event on the plot comes from a finger. */
  function fromTouch(event?: PointerEvent | MouseEvent) {
    return Boolean(event) && ((event as PointerEvent).pointerType || pointer) === 'touch'
  }
  function select(index: number, event?: PointerEvent | MouseEvent, above = false) {
    const count = options.count()
    if (!count) return
    const next = Math.max(0, Math.min(count - 1, index))
    selected.value = next
    anchor.value = { x: options.center(next), clientY: event?.clientY, above, touch: fromTouch(event) }
  }
  /** Pointer handlers for a mark's hit area. Touch selects on tap; a drag is handled on the plot as a whole. */
  function hit(index: number, above = false) {
    return {
      pointermove: (event: PointerEvent) => { if (event.pointerType !== 'touch') select(index, event, above) },
      click: (event: MouseEvent) => select(index, event, above),
    }
  }
  /** The mark whose centre is nearest to a horizontal position inside the plot. */
  function nearest(x: number) {
    let best = 0, distance = Infinity
    for (let index = 0, count = options.count(); index < count; index++) {
      const gap = Math.abs(options.center(index) - x)
      if (gap < distance) { best = index; distance = gap }
    }
    return best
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
  function onPointerdown(event: PointerEvent) {
    pointer = event.pointerType
    drag = event.pointerType === 'touch' && event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY, walking: false } : null
  }
  function onPointermove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id || !host.value) return
    if (!drag.walking) {
      const across = Math.abs(event.clientX - drag.x), along = Math.abs(event.clientY - drag.y)
      if (across < SCRUB_START || across < along) return
      drag.walking = true
    }
    const index = nearest(event.clientX - host.value.getBoundingClientRect().left)
    if (index === selected.value) return
    select(index, event)
    options.scrubbed?.(index)
  }
  function onPointerup(event: PointerEvent) {
    if (drag?.id === event.pointerId) drag = null
  }
  /** The browser took the gesture over to scroll the page: the plot is moving away, and so is its detail. */
  function onPointercancel(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return
    drag = null
    dismiss()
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
  const listeners = {
    keydown: onKeydown, pointerdown: onPointerdown, pointermove: onPointermove, pointerup: onPointerup,
    pointercancel: onPointercancel, pointerleave: onPointerleave, blur: dismiss,
  }
  return { host, width, height, ready, viewBox, selected, anchor, select, hit, dismiss, fromTouch, listeners }
}
