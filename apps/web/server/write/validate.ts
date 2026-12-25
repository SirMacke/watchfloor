/**
 * Minimal input validation for write routes. Every route validates its whole body before touching the
 * database, rejects unknown fields, and reports the first bad field. Error messages never echo amounts.
 */
import { typedNumber, unclearComma } from '../../shared/utils/typed-number'
import { WriteError } from './errors'

type Body = Record<string, unknown>

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DECIMAL = /^[+-]?\d{1,20}(\.\d{1,10})?$/
const CURRENCY = /^[A-Z][A-Z0-9]{1,9}$/

export function object(value: unknown, allowed: readonly string[], field = 'body'): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WriteError(400, 'invalid', 'Expected an object', field)
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new WriteError(400, 'unknown_field', 'Unknown field', key)
  return value as Body
}

export function text(body: Body, key: string, { max = 200, min = 1 } = {}): string {
  const value = body[key]
  if (typeof value !== 'string') throw new WriteError(400, 'required', 'Required', key)
  const trimmed = value.normalize('NFC').trim()
  if (trimmed.length < min || trimmed.length > max) throw new WriteError(400, 'length', `Must be ${min}–${max} characters`, key)
  return trimmed
}
export const optText = (body: Body, key: string, options?: { max?: number }) =>
  body[key] === undefined || body[key] === null || body[key] === '' ? undefined : text(body, key, options)

export function oneOf<T extends string>(body: Body, key: string, values: readonly T[]): T {
  const value = body[key]
  if (typeof value !== 'string' || !values.includes(value as T)) throw new WriteError(400, 'invalid', 'Not an allowed value', key)
  return value as T
}
export const optOneOf = <T extends string>(body: Body, key: string, values: readonly T[]) =>
  body[key] === undefined || body[key] === null ? undefined : oneOf(body, key, values)

export function date(body: Body, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z')) ||
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) throw new WriteError(400, 'invalid_date', 'Expected YYYY-MM-DD', key)
  return value
}
export const optDate = (body: Body, key: string) => body[key] === undefined || body[key] === null || body[key] === '' ? undefined : date(body, key)

export function month(body: Body, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !MONTH.test(value)) throw new WriteError(400, 'invalid_month', 'Expected YYYY-MM', key)
  return value
}

/** A decimal string or a finite number, returned as a canonical decimal string. */
export function decimal(body: Body, key: string, { positive = false, nonNegative = false } = {}): string {
  let value = body[key]
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value)
  if (typeof value !== 'string') throw new WriteError(400, 'required', 'Required', key)
  if (unclearComma(value)) {
    throw new WriteError(400, 'invalid_amount', 'Unclear number: thousands or decimals? Write 4500 or 4.5 instead of 4,500', key)
  }
  const normalized = typedNumber(value)
  if (!DECIMAL.test(normalized)) throw new WriteError(400, 'invalid_amount', 'Expected a decimal number', key)
  const n = Number(normalized)
  if (positive && !(n > 0)) throw new WriteError(400, 'invalid_amount', 'Must be greater than zero', key)
  if (nonNegative && n < 0) throw new WriteError(400, 'invalid_amount', 'Must not be negative', key)
  return normalized.replace(/^\+/, '')
}

export function integer(body: Body, key: string, { min = 0, max = 100_000 } = {}): number {
  const value = body[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new WriteError(400, 'invalid', `Expected a whole number ${min}–${max}`, key)
  }
  return value
}
export const optInteger = (body: Body, key: string, options?: { min?: number, max?: number }) =>
  body[key] === undefined ? undefined : integer(body, key, options)

export function bool(body: Body, key: string, fallback?: boolean): boolean {
  const value = body[key]
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value !== 'boolean') throw new WriteError(400, 'invalid', 'Expected true or false', key)
  return value
}

export function list(body: Body, key: string, { max = 50, min = 0 } = {}): unknown[] {
  const value = body[key] ?? []
  if (!Array.isArray(value) || value.length > max || value.length < min) throw new WriteError(400, 'invalid', `Expected a list (${min}–${max})`, key)
  return value
}

export function currency(body: Body, key: string): string {
  const value = typeof body[key] === 'string' ? (body[key] as string).trim().toUpperCase() : body[key]
  if (typeof value !== 'string' || !CURRENCY.test(value)) throw new WriteError(400, 'invalid_currency', 'Expected a currency code', key)
  return value
}
export const optCurrency = (body: Body, key: string) => body[key] === undefined || body[key] === null || body[key] === '' ? undefined : currency(body, key)

export function id(body: Body, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !/^[\w:.-]{1,80}$/.test(value)) throw new WriteError(400, 'invalid_id', 'Expected an id', key)
  return value
}
export const optId = (body: Body, key: string) => body[key] === undefined || body[key] === null || body[key] === '' ? undefined : id(body, key)
export const param = (params: Record<string, string | undefined>, key: string) => id(params as Body, key)
