import Decimal from 'decimal.js'
import { closeRevisionHeads, entryContext, isEngineRevision, movementsInMonth } from '@watchfloor/db'
import type { EntryAccount, EntryClose, EntryContext, FlowType, MovementsResponse, ReportingClass, ValuationMode } from '../../shared/types/write'
import { closePolicy, localDate, localMonth, type WriteHandler } from './context'
import { importFormats } from './imports-named'
import * as v from './validate'

/** GET /api/entry/context — choices for the entry screens (ids, names, pockets, tags, closes). */
export const contextHandler: WriteHandler<EntryContext> = async (ctx) => {
  const now = ctx.now()
  const data = await entryContext(ctx.db, localDate(now))
  const rows = await closeRevisionHeads(ctx.db)
  const latest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) latest.set(row.month.slice(0, 7), row)
  const closes: EntryClose[] = [...latest.values()].reverse().map(row => {
    const summary = row.results as { net?: number, state?: string }
    return { month: row.month.slice(0, 7), revision: row.revisionNo, reason: row.reason, createdAt: row.createdAt,
      engine: isEngineRevision(row), net: typeof summary.net === 'number' ? summary.net : null, state: summary.state ?? 'closed' }
  })
  return {
    entities: data.entities.map(e => ({ id: e.id, name: e.name, kind: e.kind })),
    institutions: data.institutions.map(i => ({ id: i.id, name: i.name })),
    accounts: data.accounts.map((a): EntryAccount => ({
      id: a.id, slug: a.slug, name: a.name, type: a.type, holderId: a.holderEntityId, institutionId: a.institutionId, institution: a.institution,
      reportingClass: a.reportingClass as ReportingClass, liquidityTier: a.liquidityTier, freshnessDays: a.freshnessDays, openedOn: a.openedOn,
      closedOn: a.closedOn, maturityDate: a.maturityDate, companyId: a.companyEntityId, savingsOnly: a.savingsOnly, mode: a.mode as ValuationMode, pockets: a.pockets,
    })),
    ownership: data.ownership.map(o => ({ holderId: o.holderEntityId, companyId: o.entityId, percent: new Decimal(o.share).times(100).toFixed() })),
    instruments: data.instruments.map(i => ({ id: i.id, name: i.name, symbol: i.symbol, kind: i.kind, quoteUnit: i.quoteUnit })),
    tags: data.tags.map(t => ({ id: t.id, name: t.name })),
    milestones: data.milestones.map(m => ({ id: m.id, date: m.date, label: m.label, tagId: m.tagId })),
    closes, importFormats: importFormats(), baseCurrency: closePolicy().baseCurrency!, currentMonth: localMonth(now),
  }
}

/** GET /api/entry/movements?month=YYYY-MM — movements of a month for tagging. */
export const movementsHandler: WriteHandler<MovementsResponse> = async (ctx) => {
  const month = ctx.query.month ? v.month({ month: ctx.query.month }, 'month') : localMonth(ctx.now())
  const rows = await movementsInMonth(ctx.db, month)
  return {
    month,
    movements: rows.map(m => ({ id: m.id, accountId: m.accountId, account: m.account, date: m.effectiveDate, amount: m.amount, currency: m.unit,
      description: m.description, flowType: m.flowType as FlowType, tagIds: m.tagIds })),
  }
}
