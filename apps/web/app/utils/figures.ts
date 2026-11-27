import { fmt } from '#shared/utils/format'

/**
 * Key figure at a glance: 4.48M, 157K, 9 500. Small amounts stay exact so a new
 * instance never reads "0.00M".
 */
export function shortAmount(value: number, showSign = false) {
  const size = Math.abs(value)
  const sign = value < 0 ? '−' : showSign && value > 0 ? '+' : ''
  const body = size >= 999_500 ? (size / 1e6).toFixed(2) + 'M' : size >= 9_950 ? (size / 1e3).toFixed() + 'K' : fmt(size)
  return sign + body
}
