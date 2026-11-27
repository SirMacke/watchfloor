import { sql } from 'drizzle-orm'
import { boolean, check, date, jsonb, pgEnum, pgTable, pgView, text, unique } from 'drizzle-orm/pg-core'
import { account, entity } from './accounts'
import { id, money, quantity, type Json } from './common'
import { importFile } from './evidence'
import { movement } from './flows'

export const asset = pgTable('asset', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), name: text('name').notNull(),
  quantity: quantity('quantity').notNull(), cost: money('cost').notNull(), unit: text('unit').notNull(),
  purchaseDate: date('purchase_date').notNull(), depreciationRule: jsonb('depreciation_rule').$type<Json>().notNull(),
  evidence: text('evidence'),
}, t => [check('asset_initial_lot', sql`${t.quantity} > 0 and ${t.cost} >= 0`)])
export const ownershipInterest = pgTable('ownership_interest', {
  id: id(), holderEntityId: text('holder_entity_id').notNull().references(() => entity.id),
  entityId: text('entity_id').references(() => entity.id), assetId: text('asset_id').references(() => asset.id),
  share: quantity('share').notNull(), effectiveFrom: date('effective_from').notNull(), effectiveTo: date('effective_to'),
}, t => [check('ownership_target', sql`num_nonnulls(${t.entityId}, ${t.assetId}) = 1 and ${t.holderEntityId} is distinct from ${t.entityId}`),
  check('ownership_fraction', sql`${t.share} > 0 and ${t.share} <= 1`),
  check('ownership_dates', sql`${t.effectiveTo} > ${t.effectiveFrom}`)])
export const eventKind = pgEnum('asset_event_kind', ['buy', 'valuation', 'comps', 'sale', 'write_off', 'insurance_claim', 'insurance_payout'])
export const assetEvent = pgTable('asset_event', {
  id: id(), assetId: text('asset_id').notNull().references(() => asset.id), effectiveDate: date('effective_date').notNull(),
  kind: eventKind('kind').notNull(), quantity: quantity('quantity'), amount: money('amount'), carryingAmount: money('carrying_amount'),
  movementId: text('movement_id').references(() => movement.id), evidence: text('evidence'),
})

export const companyStatementLine = pgTable('company_statement_line', {
  id: id(), companyEntityId: text('company_entity_id').notNull().references(() => entity.id), periodMonth: date('period_month').notNull(),
  basAccount: text('bas_account').notNull(), label: text('label').notNull(), section: text('section').notNull(),
  amount: money('amount').notNull(), unit: text('unit').notNull(), complete: boolean('complete').notNull(),
  reconciled: boolean('reconciled').notNull().default(false), importRef: text('import_ref').references(() => importFile.id),
}, t => [unique().on(t.companyEntityId, t.periodMonth, t.basAccount),
  check('statement_month_start', sql`extract(day from ${t.periodMonth}) = 1`)])
export const shareholderContribution = pgTable('shareholder_contribution', {
  id: id(), companyEntityId: text('company_entity_id').notNull().references(() => entity.id),
  holderEntityId: text('holder_entity_id').notNull().references(() => entity.id), effectiveDate: date('effective_date').notNull(),
  conditional: boolean('conditional').notNull(), amount: money('amount').notNull(), repaidAmount: money('repaid_amount').notNull().default('0'),
  unit: text('unit').notNull(), evidence: text('evidence'),
}, t => [check('contribution_repayment', sql`${t.amount} > 0 and ${t.repaidAmount} between 0 and ${t.amount}
  and (${t.conditional} or ${t.repaidAmount} = 0)`)])

// One statement plus its separately identified impairment evidence per account, date and currency.
export const loanBookStatement = pgTable('loan_book_statement', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), effectiveDate: date('effective_date').notNull(),
  currency: text('currency').notNull(), cash: money('cash').notNull(), principal: money('principal').notNull(),
  impairment: money('impairment').notNull(), impairmentEvidence: text('impairment_evidence'),
  maturityBands: jsonb('maturity_bands').$type<Record<string, string>>(), latePrincipal: money('late_principal'),
}, t => [unique().on(t.accountId, t.effectiveDate, t.currency),
  check('loan_book_amounts', sql`${t.cash} >= 0 and ${t.principal} >= 0 and ${t.impairment} between 0 and ${t.principal}
    and (${t.impairment} = 0 or ${t.impairmentEvidence} is not null)`)])
export const loanBook = pgView('loan_book').as(qb => qb.select({
  accountId: loanBookStatement.accountId, effectiveDate: loanBookStatement.effectiveDate, currency: loanBookStatement.currency,
  cash: loanBookStatement.cash, principal: loanBookStatement.principal, impairment: loanBookStatement.impairment,
  latePrincipal: loanBookStatement.latePrincipal, maturityBands: loanBookStatement.maturityBands,
  net: sql<string>`${loanBookStatement.cash} + ${loanBookStatement.principal} - ${loanBookStatement.impairment}`.as('net'),
}).from(loanBookStatement))
export const loanBookEvent = pgTable('loan_book_event', {
  id: id(), accountId: text('account_id').notNull().references(() => account.id), claimRef: text('claim_ref').notNull(),
  effectiveDate: date('effective_date').notNull(), kind: text('kind').notNull(), amount: money('amount').notNull(),
  unit: text('unit').notNull(), movementId: text('movement_id').references(() => movement.id),
})
