/** Column with rounded top corners, as an SVG path. */
export function topBar(x: number, y: number, width: number, height: number) {
  const bottom = y + height, right = x + width
  const r = Math.max(0, Math.min(4, width / 2, height))
  return ['M', x, bottom, 'V', y + r, 'Q', x, y, x + r, y, 'H', right - r, 'Q', right, y, right, y + r, 'V', bottom, 'Z'].join(' ')
}
export const crisp = (value: number) => Math.round(value) + .5
export const points = (pairs: (readonly [number, number])[]) => pairs.map(pair => pair.join(',')).join(' ')
