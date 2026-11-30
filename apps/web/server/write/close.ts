import {
  closeRevisionHeads, closeRevisionsOf, isEngineRevision, loadValuationData, publishCloseRevisions, reportingOwners, revisionFromRow, revisionRow,
} from '@watchfloor/db'
import { closeMonth, publishCorrection, type CloseRevision, type ReportingPolicy, type ValuationData } from '@watchfloor/domain'
import type { CloseResult, CorrectionResult } from '../../shared/types/write'
import { audit, closePolicy, localMonth, type WriteContext, type WriteHandler } from './context'
import { WriteError } from './errors'
import * as v from './validate'

const MONTHLY = 'Monthly close'

/**
 * The policy closes and the read model value with: `closePolicy()` plus the household, i.e. the person entities that
 * hold accounts (`reportingOwners`), so a co-owner's share of a jointly owned asset is not counted.
 */
export function valuationPolicy(data: Pick<ValuationData, 'accounts' | 'entities'>): ReportingPolicy {
  const owners = reportingOwners(data)
  return { ...closePolicy(), ...(owners ? { ownerIds: owners } : {}) }
}

/** The closed months with their revisions; `full` loads the pinned inputs, only for the months asked for. */
async function history(ctx: WriteContext, full?: string[] | 'all') {
  const heads = await closeRevisionHeads(ctx.db)
  const months = full === 'all' ? [...new Set(heads.map(h => h.month.slice(0, 7)))] : full ?? []
  const rows = full ? await closeRevisionsOf(ctx.db, months) : heads as Awaited<ReturnType<typeof closeRevisionsOf>>
  const byMonth = new Map<string, typeof rows>()
  for (const row of rows) byMonth.set(row.month.slice(0, 7), [...(byMonth.get(row.month.slice(0, 7)) ?? []), row])
  return byMonth
}

/** POST /api/closes — close a month with the inputs recorded so far; the revision is immutable. */
export const closeMonthHandler: WriteHandler<CloseResult> = async (ctx) => {
  const body = v.object(ctx.body, ['month'])
  const month = v.month(body, 'month')
  const now = ctx.now()
  if (month > localMonth(now)) throw new WriteError(400, 'invalid_month', 'In the future', 'month')
  if ((await history(ctx)).has(month)) throw new WriteError(409, 'closed', 'Already closed; publish a correction instead', 'month')
  const data = await loadValuationData(ctx.db)
  const revision = closeMonth({ month, inputCutoff: now.toISOString(), data, policy: valuationPolicy(data) }, { createdAt: now.toISOString() })
  const [stored] = await publishCloseRevisions(ctx.db, [revisionRow(revision, MONTHLY)])
  await audit(ctx, 'close.published', stored!.id)
  return { month, revision: stored!.revisionNo, complete: revision.results.complete, net: revision.results.totals.netWorth, unchanged: false }
}

/**
 * POST /api/closes/corrections — re-close closed months against today's inputs and publish a superseding
 * revision, with the reason, for every month whose numbers changed. All or nothing. Revisions written before
 * the engine (the demo seed) are left as they are.
 */
export const correctionHandler: WriteHandler<CorrectionResult> = async (ctx) => {
  const body = v.object(ctx.body, ['reason', 'months'])
  const reason = v.text(body, 'reason', { min: 3, max: 300 })
  const requested = body.months === undefined ? undefined : v.list(body, 'months', { min: 1, max: 600 }).map((_, i, all) => v.month(all as never, String(i)))
  const byMonth = await history(ctx, requested ?? 'all')
  for (const month of requested ?? []) if (!byMonth.has(month)) throw new WriteError(400, 'not_closed', 'Not closed', 'months')
  const chains: CloseRevision[] = []
  const skipped: string[] = []
  for (const [month, rows] of byMonth) {
    if (requested && !requested.includes(month)) continue
    if (!rows.every(isEngineRevision)) { skipped.push(month); continue }
    rows.forEach((row, i) => chains.push(revisionFromRow(row, rows[i - 1])!))
  }
  if (!chains.length) return { published: [], unchanged: [], skipped }
  const now = ctx.now().toISOString()
  const data = await loadValuationData(ctx.db)
  const { published, unchanged } = publishCorrection({ revisions: chains, data, inputCutoff: now, reason, createdAt: now })
  const stored = await publishCloseRevisions(ctx.db, published.map(revision => revisionRow(revision, reason)))
  for (const row of stored) await audit(ctx, 'close.corrected', row.id)
  return {
    published: published.map((revision, i) => ({ month: revision.month, revision: stored[i]!.revisionNo, net: revision.results.totals.netWorth })),
    unchanged, skipped,
  }
}
