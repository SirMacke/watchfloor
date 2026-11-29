const KEY = 'watchfloor.backdrop'

/**
 * Whether the background moves. On by default; the choice is kept in this browser (localStorage), not on
 * the server. `prefers-reduced-motion` stops the motion in CSS regardless of this switch.
 */
export function useBackdrop() {
  const moving = useState('backdrop-moving', () => true)
  /** Read the stored choice once the page runs in the browser (the server always renders "on"). */
  function restore() {
    try { moving.value = localStorage.getItem(KEY) !== 'still' } catch { /* storage blocked: keep the default */ }
  }
  function toggle() {
    moving.value = !moving.value
    try { localStorage.setItem(KEY, moving.value ? 'moving' : 'still') } catch { /* not kept, still applies to this visit */ }
  }
  return { moving, restore, toggle }
}
