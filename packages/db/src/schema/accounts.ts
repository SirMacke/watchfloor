import { sql } from 'drizzle-orm'
import { boolean, check, date, integer, pgEnum, pgTable, text, unique } from 'drizzle-orm/pg-core'
import { bytes, id, instant } from './common'

export const entityKind = pgEnum('entity_kind', ['person', 'company'])
export const reportingClass = pgEnum('reporting_class', ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto', 'liability'])
export const valuationMode = pgEnum('valuation_mode', ['total', 'components'])

export const person = pgTable('person', { id: id(), name: text('name').notNull() })
export const entity = pgTable('entity', {
  id: id(), name: text('name').notNull(), kind: entityKind('kind').notNull(),
  personId: text('person_id').references(() => person.id).unique(),
}, t => [check('person_entity_link', sql`(${t.kind} = 'person') = (${t.personId} is not null)`)])

export const institution = pgTable('institution', { id: id(), name: text('name').notNull() })
export const connection = pgTable('connection', {
  id: id(), institutionId: text('institution_id').notNull().references(() => institution.id),
  name: text('name').notNull(), authState: text('auth_state').notNull(),
  consentExpiry: instant('consent_expiry'), verifiedReadOnly: boolean('verified_read_only').notNull().default(false),
  credentialCiphertext: bytes('credential_ciphertext'), credentialNonce: bytes('credential_nonce'),
  wrappedKey: bytes('wrapped_key'), keyVersion: text('key_version'), syncCursor: text('sync_cursor'),
}, t => [
  check('credential_envelope', sql`num_nonnulls(${t.credentialCiphertext}, ${t.credentialNonce}, ${t.wrappedKey}, ${t.keyVersion}) in (0, 4)`),
  check('credential_read_only', sql`${t.credentialCiphertext} is null or ${t.verifiedReadOnly}`),
  unique('connection_institution_key').on(t.id, t.institutionId),
])

export const account = pgTable('account', {
  id: id(), name: text('name').notNull(),
  /** The readable part of the account's address, derived from the name and unique (`../slug.ts`, D-0025). */
  slug: text('slug').notNull().unique(),
  type: text('type').notNull(),
  holderEntityId: text('holder_entity_id').notNull().references(() => entity.id),
  institutionId: text('institution_id').notNull().references(() => institution.id),
  connectionId: text('connection_id').references(() => connection.id),
  reportingClass: reportingClass('reporting_class').notNull(), liquidityTier: text('liquidity_tier').notNull(),
  freshnessDays: integer('freshness_days').notNull(), openedOn: date('opened_on').notNull(),
  closedOn: date('closed_on'), maturityDate: date('maturity_date'),
  /** The company whose shares a `company` account holds (valued at book equity × ownership, plan §5.2). */
  companyEntityId: text('company_entity_id').references(() => entity.id),
  /**
   * A cash account that never pays for anything (a savings account money only moves into and out of from own
   * accounts): cash flow does not need its statements for a month to be complete (D-0031).
   */
  savingsOnly: boolean('savings_only').notNull().default(false),
}, t => [check('freshness_nonnegative', sql`${t.freshnessDays} >= 0`),
  check('account_lifetime', sql`${t.closedOn} >= ${t.openedOn}`),
  check('company_link_class', sql`${t.companyEntityId} is null or ${t.reportingClass} = 'company'`),
  check('company_link_not_holder', sql`${t.companyEntityId} is distinct from ${t.holderEntityId}`)])

/** Slugs an account had before a rename. They keep resolving to it, and are never given to another account. */
export const accountSlugAlias = pgTable('account_slug_alias', {
  slug: text('slug').primaryKey(), accountId: text('account_id').notNull().references(() => account.id),
  retiredAt: instant('retired_at').notNull().defaultNow(),
})

export const accountValuationMode = pgTable('account_valuation_mode', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id),
  mode: valuationMode('mode').notNull(), effectiveFrom: date('effective_from').notNull(), effectiveTo: date('effective_to'),
}, t => [unique().on(t.accountId, t.effectiveFrom), check('mode_dates', sql`${t.effectiveTo} > ${t.effectiveFrom}`)])

export const pocket = pgTable('pocket', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), currency: text('currency').notNull(),
}, t => [unique().on(t.accountId, t.currency), unique().on(t.accountId, t.id)])
export const instrument = pgTable('instrument', {
  id: id(), name: text('name').notNull(), kind: text('kind').notNull(),
  symbol: text('symbol').notNull(), chain: text('chain'), quoteUnit: text('quote_unit').notNull(),
}, t => [unique().on(t.kind, t.symbol, t.chain, t.quoteUnit).nullsNotDistinct()])

export type Account = typeof account.$inferSelect
