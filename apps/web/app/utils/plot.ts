/** Column with rounded top corners, as an SVG path. */
export function topBar(x: number, y: number, width: number, height: number) {
  const bottom = y + height, right = x + width
  const r = Math.max(0, Math.min(4, width / 2, height))
  return ['M', x, bottom, 'V', y + r, 'Q', x, y, x + r, y, 'H', right - r, 'Q', right, y, right, y + r, 'V', bottom, 'Z'].join(' ')
}
/** Axis ticks at round values (1, 2, 2.5 or 5 times a power of ten): about `target` lines, the last at or above `max`. */
export function niceScale(max: number, target = 5) {
  const raw = Math.max(max, 1) / target
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= raw) ?? 10) * magnitude
  const ceiling = Math.ceil(max / step) * step
  return { step, ceiling, marks: Array.from({ length: Math.round(ceiling / step) + 1 }, (_, index) => index * step) }
}
export const crisp = (value: number) => Math.round(value) + .5
export const points = (pairs: (readonly [number, number])[]) => pairs.map(pair => pair.join(',')).join(' ')
