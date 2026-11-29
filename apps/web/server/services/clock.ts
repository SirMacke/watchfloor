import { demoMode } from './db'

/** The demo dataset is anchored on this instant (its open month is observed on 26 Nov 2026). */
export const DEMO_NOW = '2026-11-27T14:32:00+01:00'

/**
 * "Now" for the read side: `WATCHFLOOR_NOW` (ISO 8601) when set, the fixed demo instant on a demo
 * instance, else the system clock. Ages, the open month and input cutoffs all derive from it.
 */
export function now(): Date {
  const pinned = process.env.WATCHFLOOR_NOW || (demoMode() ? DEMO_NOW : '')
  const date = pinned ? new Date(pinned) : new Date()
  if (Number.isNaN(date.getTime())) throw new RangeError('WATCHFLOOR_NOW is not an ISO 8601 instant')
  return date
}

/** ISO 8601 with the instance's UTC offset, e.g. 2026-11-27T14:32:00+01:00. */
export function isoWithOffset(date: Date, timezone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(date).map(part => [part.type, part.value]))
  const offset = parts.timeZoneName === 'GMT' ? '+00:00' : String(parts.timeZoneName).replace('GMT', '')
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`
}

/** Short age for status lines: "4 min", "3 h", "9 d", "5 mo", "7 y". */
export function age(from: Date | string, to: Date): string {
  const minutes = Math.max(0, Math.round((to.getTime() - new Date(from).getTime()) / 60000))
  if (minutes < 60) return `${minutes} min`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h`
  const days = Math.round(minutes / 1440)
  if (days < 60) return `${days} d`
  return days < 730 ? `${Math.round(days / 30.44)} mo` : `${Math.round(days / 365.25)} y`
}
