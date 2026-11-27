// Minimal exact decimal helpers on BigInt, so this package has no dependencies.
// Values are plain decimal strings ("11.00096", "-0.5"); results are trimmed of trailing zeros.

const DECIMAL = /^([+-])?(\d+)(?:\.(\d+))?$/u

export class MarketDataError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'MarketDataError'
  }
}

interface Scaled { value: bigint; scale: number }

function scaled(text: string): Scaled {
  const match = DECIMAL.exec(text.trim())
  if (!match || text.length > 64) throw new MarketDataError(`Invalid decimal: ${text.slice(0, 32)}`)
  const fraction = match[3] ?? ''
  const value = BigInt(`${match[2]}${fraction}`)
  return { value: match[1] === '-' ? -value : value, scale: fraction.length }
}

function format(value: bigint, scale: number): string {
  const negative = value < 0n
  let digits = (negative ? -value : value).toString().padStart(scale + 1, '0')
  let fraction = scale > 0 ? digits.slice(-scale) : ''
  digits = scale > 0 ? digits.slice(0, -scale) : digits
  fraction = fraction.replace(/0+$/u, '')
  const text = fraction ? `${digits}.${fraction}` : digits
  return negative && text !== '0' ? `-${text}` : text
}

/** Exact JSON/CSV number text to a canonical decimal string; accepts exponent notation. */
export function toDecimal(value: string | number): string {
  let text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : value.trim()
  const exp = /^([+-]?\d+(?:\.\d+)?)[eE]([+-]?\d+)$/u.exec(text)
  if (exp) {
    const { value: v, scale } = scaled(exp[1]!)
    const shift = Number(exp[2])
    if (Math.abs(shift) > 40) throw new MarketDataError('Exponent out of range')
    // v × 10^-scale × 10^shift
    text = shift - scale >= 0 ? format(v * 10n ** BigInt(shift - scale), 0) : format(v, scale - shift)
  }
  const { value: v, scale } = scaled(text)
  return format(v, scale)
}

/** a / b rounded half away from zero to `digits` decimal places. */
export function divide(a: string, b: string, digits = 10): string {
  const x = scaled(a)
  const y = scaled(b)
  if (y.value === 0n) throw new MarketDataError('Division by zero')
  // a/b = (x.value / 10^x.scale) / (y.value / 10^y.scale)
  const numerator = x.value * 10n ** BigInt(y.scale + digits + 1)
  const denominator = y.value * 10n ** BigInt(x.scale)
  let q = numerator / denominator
  const sign = q < 0n ? -1n : 1n
  q = (q + sign * 5n) / 10n
  return format(q, digits)
}

export function compare(a: string, b: string): number {
  const x = scaled(a)
  const y = scaled(b)
  const scale = Math.max(x.scale, y.scale)
  const l = x.value * 10n ** BigInt(scale - x.scale)
  const r = y.value * 10n ** BigInt(scale - y.scale)
  return l < r ? -1 : l > r ? 1 : 0
}

/** Parses JSON keeping each number's exact source text (as a decimal string) where the runtime allows it. */
export function parseJsonExact(text: string): unknown {
  return JSON.parse(text, function reviver(this: unknown, _key: string, value: unknown, context?: { source?: string }) {
    if (typeof value !== 'number') return value
    return toDecimal(context?.source ?? value)
  } as (this: unknown, key: string, value: unknown) => unknown)
}
