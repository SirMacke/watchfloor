import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { account } from './accounts'
import { id, money } from './common'
import { importFile, sourceKind } from './evidence'

export const flowType = pgEnum('flow_type', ['income', 'spending', 'transfer', 'investment_reallocation', 'debt_principal', 'interest', 'fee', 'tax', 'dividend', 'refund'])
export const category = pgEnum('spending_category', [
  'housing', 'groceries', 'transport', 'health', 'leisure', 'restaurants', 'subscriptions', 'shopping', 'utilities', 'travel', 'fees', 'other', 'unclassified',
])
export const rule = pgTable('rule', {
  id: id(), name: text('name').notNull(), priority: integer('priority').notNull(), enabled: boolean('enabled').notNull().default(true),
  matchers: jsonb('matchers').$type<{ field: 'payer' | 'payee' | 'description', pattern: string }[]>().notNull(),
  flowType: flowType('flow_type').notNull(), category: category('category'),
})
export const movement = pgTable('movement', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), effectiveDate: date('effective_date').notNull(),
  amount: money('amount').notNull(), unit: text('unit').notNull(), flowType: flowType('flow_type').notNull(),
  category: category('category'), description: text('description').notNull(), counterparty: text('counterparty'),
  transferGroup: text('transfer_group'), classification: text('classification').notNull().default('manual'),
  ruleId: text('rule_id').references(() => rule.id), sourceKind: sourceKind('source_kind').notNull(),
  sourceScope: text('source_scope').notNull().default('default'), sourceFingerprint: text('source_fingerprint').notNull(),
  importRef: text('import_ref').references(() => importFile.id),
}, t => [unique('movement_source_identity').on(t.accountId, t.sourceKind, t.sourceScope, t.sourceFingerprint),
  index('movement_account_date').on(t.accountId, t.effectiveDate)])
export const movementSplit = pgTable('movement_split', {
  id: id(), movementId: text('movement_id').notNull().references(() => movement.id), amount: money('amount').notNull(),
  flowType: flowType('flow_type').notNull(), category: category('category'),
})
export const tag = pgTable('tag', { id: id(), name: text('name').notNull().unique() })
export const movementTag = pgTable('movement_tag', {
  movementId: text('movement_id').notNull().references(() => movement.id), tagId: text('tag_id').notNull().references(() => tag.id),
}, t => [primaryKey({ columns: [t.movementId, t.tagId] })])
export const accountTag = pgTable('account_tag', {
  accountId: text('account_id').notNull().references(() => account.id), tagId: text('tag_id').notNull().references(() => tag.id),
}, t => [primaryKey({ columns: [t.accountId, t.tagId] })])
export const milestone = pgTable('milestone', {
  id: id(), date: date('date').notNull(), label: text('label').notNull(),
  tagId: text('tag_id').references(() => tag.id), planned: boolean('planned').notNull().default(false),
})
export const coverageInterval = pgTable('coverage_interval', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), from: date('from_date').notNull(),
  to: date('to_date').notNull(), complete: boolean('complete').notNull(), evidence: text('evidence'),
}, t => [check('coverage_dates', sql`${t.to} >= ${t.from}`)])
export type Movement = typeof movement.$inferSelect
