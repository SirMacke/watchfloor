import type { EffectiveDate, Instant, Month } from './types'

export const DEFAULT_TIMEZONE = 'Europe/Stockholm'
const DAY = 86_400_000
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timezone: string): Intl.DateTimeFormat {
  let format = formatters.get(timezone)
  if (!format) {
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    formatters.set(timezone, format)
  }
  return format
}

function localTimestamp(ms: number, timezone: string): string {
  const parts = Object.fromEntries(formatter(timezone).formatToParts(ms).map(({ type, value }) => [type, value]))
  return `${parts.year!.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

function utcDate(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`)
  if (!datePattern.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Invalid calendar date: ${date}`)
  }
  return ms
}

export function instantMs(value: Instant): number {
  if (!timestampPattern.test(value)) throw new RangeError(`Invalid timestamp: ${value}`)
  utcDate(value.slice(0, 10))
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || value.slice(11, 13) === '24') throw new RangeError(`Invalid timestamp: ${value}`)
  return ms
}

function localInstant(value: string, timezone: string): number {
  const target = Date.parse(`${value}Z`)
  const probes = [target - DAY, target, target + DAY]
  const candidates = probes.map((probe) => {
    const offset = Date.parse(`${localTimestamp(probe, timezone)}Z`) - probe
    return target - offset
  }).filter((candidate) => localTimestamp(candidate, timezone) === value)
  if (candidates.length > 0) return Math.max(...candidates)

  // If the wall time was skipped, use the first real instant after it.
  let before = target - 2 * DAY
  let after = target + 2 * DAY
  while (after - before > 1000) {
    const midpoint = Math.floor((before + after) / 2000) * 1000
    if (localTimestamp(midpoint, timezone) < value) before = midpoint
    else after = midpoint
  }
  return after
}

// Start of each calendar day in each timezone. Resolving one takes several Intl calls and the engine compares
// the same few thousand dates millions of times on a large dataset, so each is resolved once per process.
const dayStarts = new Map<string, number>()
const DAY_START_LIMIT = 200_000

export function effectiveMs(date: EffectiveDate, timezone: string): number {
  if (!datePattern.test(date)) return instantMs(date)
  const key = `${timezone} ${date}`
  let ms = dayStarts.get(key)
  if (ms === undefined) {
    utcDate(date)
    ms = localInstant(`${date}T00:00:00`, timezone)
    if (dayStarts.size >= DAY_START_LIMIT) dayStarts.clear()
    dayStarts.set(key, ms)
  }
  return ms
}

export function effectiveDay(date: EffectiveDate, timezone: string): string {
  return datePattern.test(date) ? new Date(utcDate(date)).toISOString().slice(0, 10)
    : localTimestamp(instantMs(date), timezone).slice(0, 10)
}

export function daysBetween(start: string, end: string): number {
  return (utcDate(end) - utcDate(start)) / DAY
}

export function addMonths(month: Month, count: number): Month {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RangeError(`Invalid month: ${month}`)
  const date = new Date(utcDate(`${month}-01`))
  date.setUTCMonth(date.getUTCMonth() + count)
  return date.toISOString().slice(0, 7)
}

export function lastDayOfMonth(month: Month): string {
  return new Date(utcDate(`${addMonths(month, 1)}-01`) - DAY).toISOString().slice(0, 10)
}

export function monthEndCutoff(month: Month, timezone = DEFAULT_TIMEZONE): Instant {
  const time = `${lastDayOfMonth(month)}T23:59:59`
  const ms = localInstant(time, timezone)
  const cutoff = localTimestamp(ms, timezone) === time ? ms : ms - 1000
  return new Date(cutoff).toISOString()
}

export interface AsOf {
  effective: number
  recorded: number
  timezone: string
}

export function eligible(row: { effectiveDate: EffectiveDate; recordedAt?: Instant }, at: AsOf): boolean {
  return effectiveMs(row.effectiveDate, at.timezone) <= at.effective
    && (row.recordedAt === undefined || instantMs(row.recordedAt) <= at.recorded)
}

/** The calendar month (YYYY-MM) of an effective date in the reporting timezone. */
export function monthOf(date: EffectiveDate, timezone = DEFAULT_TIMEZONE): Month {
  return effectiveDay(date, timezone).slice(0, 7)
}

/** The calendar day (YYYY-MM-DD) of an instant in the reporting timezone. */
export function dayOfInstant(ms: number, timezone = DEFAULT_TIMEZONE): string {
  return localTimestamp(ms, timezone).slice(0, 10)
}

/** Inclusive list of months from `from` to `to`. */
export function monthRange(from: Month, to: Month): Month[] {
  const months: Month[] = []
  for (let month = from; month <= to; month = addMonths(month, 1)) months.push(month)
  return months
}

export function asOf(month: Month, inputCutoff: Instant, timezone = DEFAULT_TIMEZONE): AsOf {
  return { effective: instantMs(monthEndCutoff(month, timezone)), recorded: instantMs(inputCutoff), timezone }
}
