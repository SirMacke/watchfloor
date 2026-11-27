import { sql } from 'drizzle-orm'
import { check, date, integer, jsonb, pgTable, text, unique, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { id, instant, type Json } from './common'

export const closeRevision = pgTable('close_revision', {
  id: id(), month: date('month').notNull(), revisionNo: integer('revision_no').notNull(),
  supersedes: text('supersedes').references((): AnyPgColumn => closeRevision.id).unique(),
  policyVersion: text('policy_version').notNull(), inputs: jsonb('inputs').$type<Json>().notNull(),
  results: jsonb('results').$type<Json>().notNull(), contentHash: text('content_hash').notNull(),
  reason: text('reason').notNull(), createdAt: instant('created_at').defaultNow().notNull(),
}, t => [unique().on(t.month, t.revisionNo), check('close_month_start', sql`extract(day from ${t.month}) = 1`),
  check('close_revision_sequence', sql`${t.revisionNo} > 0 and (${t.revisionNo} = 1) = (${t.supersedes} is null)`),
  check('close_reason', sql`length(trim(${t.reason})) > 0`)])
export const auditEvent = pgTable('audit_event', {
  id: id(), eventType: text('event_type').notNull(), actorId: text('actor_id').notNull(), targetId: text('target_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
})

const versionFields = () => ({
  id: id(), seriesId: text('series_id').notNull(), version: integer('version').notNull(), name: text('name').notNull(),
  data: jsonb('data').$type<Json>().notNull(), createdAt: instant('created_at').notNull().defaultNow(),
})
export const plan = pgTable('plan', { ...versionFields(), closeRevisionId: text('close_revision_id').references(() => closeRevision.id) },
  t => [unique().on(t.seriesId, t.version), check('plan_version_positive', sql`${t.version} > 0`)])
export const scenario = pgTable('scenario', { ...versionFields(), planId: text('plan_id').notNull().references(() => plan.id) },
  t => [unique().on(t.seriesId, t.version), check('scenario_version_positive', sql`${t.version} > 0`)])
export const assumption = pgTable('assumption', { ...versionFields(), scenarioId: text('scenario_id').notNull().references(() => scenario.id) },
  t => [unique().on(t.seriesId, t.version), check('assumption_version_positive', sql`${t.version} > 0`)])
export const goal = pgTable('goal', { ...versionFields(), planId: text('plan_id').notNull().references(() => plan.id) },
  t => [unique().on(t.seriesId, t.version), check('goal_version_positive', sql`${t.version} > 0`)])
export type CloseRevision = typeof closeRevision.$inferSelect
