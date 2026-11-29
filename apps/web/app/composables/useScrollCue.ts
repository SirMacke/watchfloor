/**
 * Cue for a sideways scroller: bind the returned ref to the scrolling element (class `scroll-cue`).
 * While content is hidden past an edge the element carries `data-more-left` / `data-more-right`, which
 * floor.css turns into an edge fade. `end` starts the view at the far right, where the latest month is.
 */
export function useScrollCue(options: { end?: boolean } = {}) {
  const scroller = ref<HTMLElement | null>(null)
  let observer: ResizeObserver | undefined

  function update() {
    const el = scroller.value
    if (!el) return
    const room = el.scrollWidth - el.clientWidth
    el.toggleAttribute('data-more-left', el.scrollLeft > 1)
    el.toggleAttribute('data-more-right', room - el.scrollLeft > 1)
  }
  /** Jump to the latest column (again after the table's content changes). */
  function toEnd() {
    const el = scroller.value
    if (el) el.scrollLeft = el.scrollWidth
    update()
  }
  onMounted(() => {
    const el = scroller.value
    if (!el) return
    if (options.end) toEnd()
    else update()
    el.addEventListener('scroll', update, { passive: true })
    observer = new ResizeObserver(update)
    observer.observe(el)
  })
  onBeforeUnmount(() => {
    scroller.value?.removeEventListener('scroll', update)
    observer?.disconnect()
  })
  return { scroller, update, toEnd }
}
