import type { AssetClass } from '#shared/types/dashboard'

/**
 * Overview drill-down: one asset class of the History chart shown on its own. The state lives in the address
 * (`/?class=brokerage`), so Back returns to all classes and the view can be linked to.
 */

/** A class as addresses spell it: `?class=brokerage` here, `/assets/brokerage` for its page. */
export const CLASS_SLUG: Record<AssetClass, string> = {
  cash: 'cash', broker: 'brokerage', company: 'companies', p2p: 'p2p', physical: 'physical', crypto: 'crypto',
}

/** The class a `?class=` value names, when it is one the page can show; anything else means all classes. */
export function classFromQuery(value: unknown, available: readonly AssetClass[]): AssetClass | null {
  const asked = Array.isArray(value) ? value[0] : value
  return available.find(key => CLASS_SLUG[key] === asked) ?? null
}

/** Picking a class isolates it; picking the isolated class again goes back to all of them. */
export const toggleClass = (current: AssetClass | null, picked: AssetClass): AssetClass | null => current === picked ? null : picked

/** The address query with the class set or removed; everything else in it (range, tag, forecast) is kept. */
export function withClass<Q extends Record<string, unknown>>(query: Q, only: AssetClass | null): Omit<Q, 'class'> & { class?: string } {
  const { class: _dropped, ...rest } = query
  return only ? { ...rest, class: CLASS_SLUG[only] } : rest
}

/**
 * The segment of a stacked column under a vertical position: the one that contains it, else the nearest
 * within `reach` pixels (the gaps between segments, and thin segments, stay easy to hit). Null above or
 * below the column.
 */
export function segmentAt<K>(segments: readonly { key: K; y: number; height: number }[], y: number, reach = 3): K | null {
  let best: K | null = null, distance = Infinity
  for (const segment of segments) {
    const away = y < segment.y ? segment.y - y : y > segment.y + segment.height ? y - segment.y - segment.height : 0
    if (away < distance) [best, distance] = [segment.key, away]
  }
  return distance <= reach ? best : null
}
