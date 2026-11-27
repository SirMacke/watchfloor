import type { Database } from '@watchfloor/db'
import type { ReportingPolicy } from '@watchfloor/domain'
import { writeAudit } from '@watchfloor/db'

/** What a write handler gets: the database, the verified actor, route params, the parsed body and a clock. */
export interface WriteContext {
  db: Database
  /** `sub` of the verified Access identity; `dev` in local dev mode (no identity). */
  actor: string
  params: Record<string, string | undefined>
  body: unknown
  query: Record<string, string | undefined>
  /** Injected so tests can control recorded-at and input cutoffs. */
  now: () => Date
}

export type WriteHandler<T = unknown> = (ctx: WriteContext) => Promise<T>

/** Reporting policy for closes. Version it whenever a default that changes numbers changes. */
export function closePolicy(): ReportingPolicy {
  return {
    version: 'watchfloor-1',
    baseCurrency: process.env.WATCHFLOOR_BASE_CURRENCY || 'SEK',
    timezone: process.env.WATCHFLOOR_TIMEZONE || 'Europe/Stockholm',
  }
}

/** Calendar date (YYYY-MM-DD) of an instant in the instance timezone. */
export function localDate(at: Date, timezone = closePolicy().timezone!) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
  return parts
}
export const localMonth = (at: Date) => localDate(at).slice(0, 7)

export function monthEndDate(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** Audit row for a mutation: event type, actor and target id only (plan §8: no amounts). */
export const audit = (ctx: WriteContext, eventType: string, targetId?: string | null) =>
  writeAudit(ctx.db, { eventType, actorId: ctx.actor, targetId })
