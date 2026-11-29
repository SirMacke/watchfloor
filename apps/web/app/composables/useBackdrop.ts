const KEY = 'watchfloor.backdrop'
/** Where the background moves unless told otherwise: a screen with a mouse. floor.css holds the same query. */
const MOVES_BY_DEFAULT = '(pointer: fine) and (min-width: 721px)'

/**
 * Whether the background moves. On by default on a screen with a mouse, off on a phone or a touch screen,
 * where it costs battery; the switch in the top bar overrides either. The choice is kept in this browser
 * (localStorage), not on the server. `prefers-reduced-motion` stops the motion in CSS regardless of this switch.
 */
export function useBackdrop() {
  /** `null` until the page runs in the browser: the server cannot know the device, so CSS decides until then. */
  const moving = useState<boolean | null>('backdrop-moving', () => null)
  /** Read the stored choice once the page runs in the browser; without one, follow the device. */
  function restore() {
    let stored: string | null = null
    try { stored = localStorage.getItem(KEY) } catch { /* storage blocked: keep the default */ }
    moving.value = stored === 'moving' || stored === 'still' ? stored === 'moving' : matchMedia(MOVES_BY_DEFAULT).matches
  }
  function toggle() {
    moving.value = !moving.value
    try { localStorage.setItem(KEY, moving.value ? 'moving' : 'still') } catch { /* not kept, still applies to this visit */ }
  }
  return { moving, restore, toggle }
}
