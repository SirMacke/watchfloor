import { sql } from 'drizzle-orm'
import { boolean, check, date, foreignKey, index, pgEnum, pgTable, text, unique, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { account, instrument, pocket } from './accounts'
import { id, instant, money, quantity } from './common'

export const sourceKind = pgEnum('source_kind', ['manual_override', 'statement', 'api', 'psd2', 'import', 'reconstructed', 'derived'])
export const observationScope = pgEnum('observation_scope', ['account_total', 'pocket', 'position'])
export const observationStatus = pgEnum('observation_status', ['value', 'explicit_zero', 'closed'])
export const importFile = pgTable('import_file', {
  id: id(), checksum: text('checksum').notNull(), parser: text('parser').notNull(), parserVersion: text('parser_version').notNull(),
  status: text('status').notNull(), archivedPath: text('archived_path'), keyVersion: text('key_version'),
  createdAt: instant('created_at').defaultNow().notNull(),
})
export const observation = pgTable('observation', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), scope: observationScope('scope').notNull(),
  pocketId: text('pocket_id'), instrumentId: text('instrument_id').references(() => instrument.id),
  effectiveDate: date('effective_date').notNull(), recordedAt: instant('recorded_at').notNull().defaultNow(),
  amount: money('amount'), quantity: quantity('quantity'), unit: text('unit').notNull(),
  /**
   * The part of `amount` that has accrued and is not yet paid out, e.g. the interest a savings account credits once a
   * year (D-0030). The amount stays the whole value; this says how much of it cannot be withdrawn yet.
   */
  accrued: money('accrued'),
  sourceKind: sourceKind('source_kind').notNull(), sourceScope: text('source_scope').notNull().default('default'),
  sourceFingerprint: text('source_fingerprint').notNull(), importRef: text('import_ref').references(() => importFile.id),
  parserVersion: text('parser_version'), confidence: text('confidence').notNull().default('reported'),
  snapshotSetId: text('snapshot_set_id'), complete: boolean('complete').notNull().default(false),
  status: observationStatus('status').default('value').notNull(), reason: text('reason'),
  revisionOf: text('revision_of').references((): AnyPgColumn => observation.id),
}, t => [
  unique('observation_source_identity').on(t.accountId, t.sourceKind, t.sourceScope, t.scope, t.pocketId, t.instrumentId, t.sourceFingerprint).nullsNotDistinct(),
  foreignKey({ columns: [t.accountId, t.pocketId], foreignColumns: [pocket.accountId, pocket.id] }),
  check('observation_scope_target', sql`(${t.scope} = 'pocket') = (${t.pocketId} is not null) and (${t.scope} = 'position') = (${t.instrumentId} is not null)`),
  check('observation_value', sql`case when ${t.status} = 'value' then num_nonnulls(${t.amount}, ${t.quantity}) = 1
    else coalesce(${t.amount},0) = 0 and coalesce(${t.quantity},0) = 0 end`),
  check('observation_accrued', sql`${t.accrued} is null or (${t.accrued} > 0 and ${t.amount} is not null and ${t.status} = 'value' and ${t.scope} <> 'position')`),
  check('snapshot_identity', sql`not ${t.complete} or ${t.snapshotSetId} is not null`),
  check('override_reason', sql`${t.sourceKind} != 'manual_override' or nullif(trim(${t.reason}), '') is not null`),
  index('observation_account_date').on(t.accountId, t.effectiveDate, t.recordedAt),
])

export const price = pgTable('price', {
  id: id(), instrumentId: text('instrument_id').notNull().references(() => instrument.id),
  effectiveDate: date('effective_date').notNull(), provider: text('provider').notNull(),
  unit: text('unit').notNull(), amount: quantity('amount').notNull(), recordedAt: instant('recorded_at').notNull().defaultNow(),
}, t => [unique().on(t.instrumentId, t.unit, t.provider, t.effectiveDate, t.recordedAt), check('price_nonnegative', sql`${t.amount} >= 0`)])
export const fxRate = pgTable('fx_rate', {
  id: id(), base: text('base').notNull(), quote: text('quote').notNull(), effectiveDate: date('effective_date').notNull(),
  provider: text('provider').notNull(), rate: quantity('rate').notNull(), recordedAt: instant('recorded_at').notNull().defaultNow(),
}, t => [unique().on(t.base, t.quote, t.provider, t.effectiveDate, t.recordedAt),
  check('fx_direction', sql`${t.base} <> ${t.quote} and ${t.rate} > 0`)])

export type Observation = typeof observation.$inferSelect
export type NewObservation = typeof observation.$inferInsert
