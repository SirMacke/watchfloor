/**
 * The instance's own categorisation rules (D-0033): words in a movement's text → a spending category, or a flow that
 * takes it out of spending. They live in this instance's database, never in the public rule list, and are tried before
 * the built-in rules when imported movements are classified at read time.
 */
import { createRule, deleteRule, getRule, listRules, updateRule, type RuleRow } from '@watchfloor/db'
import { foldPattern } from '@watchfloor/domain'
import type { OwnRuleBody, OwnRuleRow, OwnRulesResponse } from '../../shared/types/write'
import type { CreatedResponse } from '../../shared/types/write'
import { OWN_RULE_CATEGORIES, OWN_RULE_FLOWS } from '../services/rules'
import { audit, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

const FIELDS = ['match', 'category', 'flow', 'enabled'] as const

const rowOf = (r: RuleRow): OwnRuleRow => ({
  id: r.id, match: r.matchers.map(m => m.pattern).join(', '), priority: r.priority, enabled: r.enabled,
  category: r.flowType === 'spending' ? r.category : null, flow: r.flowType === 'spending' ? null : r.flowType as OwnRuleRow['flow'],
})

/** The pattern as rules match it: folded words, `*` for any letters or digits inside a word, at least two letters or digits. */
function matchOf(body: Record<string, unknown>): string {
  const pattern = foldPattern(v.text(body, 'match', { max: 120 }))
  if (pattern.replace(/[^a-z0-9]/gu, '').length < 2) throw new WriteError(400, 'invalid', 'Enter at least two letters or digits', 'match')
  return pattern
}

/** Exactly one of a spending category (not `unclassified`) and a flow (`transfer`, `tax`, `income`). */
function targetOf(body: Record<string, unknown>) {
  const category = body.category === undefined || body.category === null ? undefined : v.oneOf(body, 'category', OWN_RULE_CATEGORIES)
  const flow = body.flow === undefined || body.flow === null ? undefined : v.oneOf(body, 'flow', OWN_RULE_FLOWS)
  if (!category === !flow) throw new WriteError(400, 'invalid', 'Choose a category or a flow', category ? 'flow' : 'category')
  return category ? { flowType: 'spending' as const, category } : { flowType: flow!, category: null }
}

/** GET /api/rules — the own rules in the order they are tried. */
export const listRulesHandler: WriteHandler<OwnRulesResponse> = async ctx => ({ rules: (await listRules(ctx.db)).map(rowOf) })

/** POST /api/rules — `{ match, category }` or `{ match, flow }`; tried after the rules there are, before the built-in ones. */
export const createRuleHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, FIELDS) as OwnRuleBody & Record<string, unknown>
  const match = matchOf(body)
  const row = await createRule(ctx.db, {
    name: match, matchers: [{ field: 'description', pattern: match }], ...targetOf(body), enabled: v.bool(body, 'enabled', true),
  })
  await audit(ctx, 'rule.created', row.id)
  return { id: row.id }
}

/** PATCH /api/rules/:id — any of `match`, `category` or `flow` (together they replace the target), `enabled`. */
export const updateRuleHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  const current = await getRule(ctx.db, id)
  if (!current) throw notFound('Rule')
  const body = v.object(ctx.body, FIELDS)
  const patch: Parameters<typeof updateRule>[2] = {}
  if (body.match !== undefined) {
    const match = matchOf(body)
    // A rule that matched on the payer or payee keeps that field.
    Object.assign(patch, { name: match, matchers: [{ field: current.matchers[0]?.field ?? 'description', pattern: match }] })
  }
  if (body.category !== undefined || body.flow !== undefined) Object.assign(patch, targetOf(body))
  if (body.enabled !== undefined) patch.enabled = v.bool(body, 'enabled')
  if (!Object.keys(patch).length) throw new WriteError(400, 'required', 'Nothing to change')
  await updateRule(ctx.db, id, patch)
  await audit(ctx, 'rule.updated', id)
  return { id }
}

/** DELETE /api/rules/:id */
export const deleteRuleHandler: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  if (ctx.body !== undefined && ctx.body !== null && Object.keys(ctx.body as object).length) throw new WriteError(400, 'unknown_field', 'No body expected')
  if (!await deleteRule(ctx.db, id)) throw notFound('Rule')
  await audit(ctx, 'rule.deleted', id)
  return { id }
}
