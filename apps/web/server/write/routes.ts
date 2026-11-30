/**
 * The write API, one entry per route file under `server/api`. Route files are one line each
 * (`export default writeRoute('POST /api/accounts')`), so tests exercise exactly these handlers.
 */
import { accruedNotesHandler } from './accrued'
import { addPocket, closeAccount, createAccount, createEntity, reopenAccount, setOwnership, updateAccount } from './accounts'
import { closeMonthHandler, correctionHandler } from './close'
import type { WriteHandler } from './context'
import {
  archiveCoverageHandler, archiveListHandler, commitHandler, inspectHandler, namedCommitHandler, namedPreviewHandler, previewHandler, reparseHandler,
} from './imports'
import { namedInspectHandler } from './imports-named'
import { fxBackfillHandler, fxRefreshHandler, jobsHandler, krakenHandler, priceBackfillHandler, priceRefreshHandler } from '../jobs/handlers'
import { instrumentsHandler, manualPriceHandler } from './prices'
import { contextHandler, movementsHandler } from './reads'
import { createRuleHandler, deleteRuleHandler, listRulesHandler, updateRuleHandler } from './rules'
import { createMilestoneHandler, createTagHandler, deleteMilestoneHandler, setMovementTagsHandler } from './tags'
import { enterValue } from './values'

export const WRITE_ROUTES = {
  'GET /api/entry/context': contextHandler,
  'GET /api/entry/movements': movementsHandler,
  'POST /api/entities': createEntity,
  'PUT /api/entities/:id/ownership': setOwnership,
  'POST /api/accounts': createAccount,
  'PATCH /api/accounts/:id': updateAccount,
  'POST /api/accounts/:id/close': closeAccount,
  'POST /api/accounts/:id/reopen': reopenAccount,
  'POST /api/accounts/:id/pockets': addPocket,
  'POST /api/accounts/:id/values': enterValue,
  'POST /api/values/accrued-notes': accruedNotesHandler,
  'POST /api/imports/inspect': inspectHandler,
  'POST /api/imports/preview': previewHandler,
  'POST /api/imports': commitHandler,
  'POST /api/imports/named/inspect': namedInspectHandler,
  'POST /api/imports/named/preview': namedPreviewHandler,
  'POST /api/imports/named': namedCommitHandler,
  'GET /api/imports/archive': archiveListHandler,
  'POST /api/imports/archive/reparse': reparseHandler,
  'POST /api/imports/archive/coverage': archiveCoverageHandler,
  'GET /api/jobs': jobsHandler,
  'POST /api/jobs/fx-backfill': fxBackfillHandler,
  'POST /api/jobs/fx-refresh': fxRefreshHandler,
  'POST /api/jobs/kraken': krakenHandler,
  'POST /api/jobs/price-backfill': priceBackfillHandler,
  'POST /api/jobs/price-refresh': priceRefreshHandler,
  'GET /api/instruments': instrumentsHandler,
  'POST /api/instruments/:id/prices': manualPriceHandler,
  'POST /api/closes': closeMonthHandler,
  'POST /api/closes/corrections': correctionHandler,
  'POST /api/tags': createTagHandler,
  'PUT /api/movements/:id/tags': setMovementTagsHandler,
  'POST /api/milestones': createMilestoneHandler,
  'DELETE /api/milestones/:id': deleteMilestoneHandler,
  'GET /api/rules': listRulesHandler,
  'POST /api/rules': createRuleHandler,
  'PATCH /api/rules/:id': updateRuleHandler,
  'DELETE /api/rules/:id': deleteRuleHandler,
} satisfies Record<string, WriteHandler>

export type WriteRoute = keyof typeof WRITE_ROUTES

/**
 * Non-GET routes that store nothing (or, for the archive coverage, nothing unless asked to): the read model
 * survives them, so a preview does not make the next page rebuild it (`plugins/db.ts`). Every other route
 * that succeeds is taken to have written.
 */
export const KEEPS_READ_MODEL: Partial<Record<WriteRoute, (result: unknown) => boolean>> = {
  'POST /api/imports/inspect': () => true,
  'POST /api/imports/preview': () => true,
  'POST /api/imports/named/inspect': () => true,
  'POST /api/imports/named/preview': () => true,
  'POST /api/imports/archive/reparse': () => true,
  'POST /api/imports/archive/coverage': result => !(result as { applied?: boolean } | undefined)?.applied,
  'POST /api/values/accrued-notes': result => !(result as { applied?: boolean } | undefined)?.applied,
}

/**
 * Second CSRF layer behind the gate's Origin check: mutations must be JSON. A cross-site HTML form cannot send
 * `application/json` without a CORS preflight, which this server never grants.
 */
export function mutationRejection(method: string, contentType: string | undefined): { status: 415, message: string } | null {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return null
  if (method === 'DELETE' && !contentType) return null
  return /^application\/json\s*(;|$)/i.test(contentType ?? '') ? null : { status: 415, message: 'Expected application/json' }
}

/** Matches a concrete method and path against the table; returns the handler and path params. */
export function matchRoute(method: string, path: string) {
  for (const key of Object.keys(WRITE_ROUTES) as WriteRoute[]) {
    const [m, pattern] = key.split(' ') as [string, string]
    if (m !== method) continue
    const names: string[] = []
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, name: string) => { names.push(name); return '([^/]+)' }) + '$')
    const hit = re.exec(path)
    if (hit) return { key, handler: WRITE_ROUTES[key] as WriteHandler, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1]!)])) }
  }
  return null
}
