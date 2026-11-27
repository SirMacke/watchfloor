import Decimal from 'decimal.js'
import type { DecimalString } from './types'

export const Num = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_EVEN })
export const ZERO = new Num(0)
export const ONE = new Num(1)

export function decimal(value: DecimalString): Decimal {
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
    throw new RangeError('Expected a finite decimal string')
  }
  const result = new Num(value)
  if (!result.isFinite()) throw new RangeError('Expected a finite decimal string')
  return result
}

export function nonnegative(value: DecimalString): Decimal {
  const result = decimal(value)
  if (result.lt(0)) throw new RangeError('Expected a nonnegative amount')
  return result
}

export function positive(value: DecimalString): Decimal {
  const result = decimal(value)
  if (result.lte(0)) throw new RangeError('Expected a positive amount')
  return result
}

export function sum(values: Iterable<Decimal>): Decimal {
  let total = ZERO
  for (const value of values) total = total.plus(value)
  return total
}

export function decimalString(value: Decimal): DecimalString {
  return value.isZero() ? '0' : value.toFixed()
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function byId<T extends { id: string }>(items: readonly T[] = []): T[] {
  return [...items].sort((a, b) => compareText(a.id, b.id))
}

export function addTo<K>(map: Map<K, Decimal>, key: K, value: Decimal): void {
  map.set(key, (map.get(key) ?? ZERO).plus(value))
}
