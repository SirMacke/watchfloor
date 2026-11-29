import Decimal from 'decimal.js'
import {
  createAccount as insertAccount, createEntity as insertEntity, ensureInstitution, ensurePocket, findAccount, getEntity, getInstitution,
  setOwnership as storeOwnership, updateAccount as patchAccount,
} from '@watchfloor/db'
import { LIQUIDITY_TIERS, REPORTING_CLASSES, VALUATION_MODES, type CreatedResponse } from '../../shared/types/write'
import { audit, localDate, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

const ACCOUNT_FIELDS = ['name', 'type', 'holderId', 'institutionId', 'institutionName', 'reportingClass', 'liquidityTier', 'freshnessDays',
  'openedOn', 'maturityDate', 'mode', 'currencies', 'modeFrom', 'companyId', 'savingsOnly'] as const

/** The account a route names in its path: by id, by slug, or by a slug it had before a rename. */
export async function accountOf(ctx: Parameters<WriteHandler>[0]) {
  const account = await findAccount(ctx.db, v.param(ctx.params, 'id'))
  if (!account) throw notFound('Account')
  return account
}

export const createEntity: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, ['name', 'kind'])
  const row = await insertEntity(ctx.db, { name: v.text(body, 'name', { max: 120 }), kind: v.oneOf(body, 'kind', ['person', 'company'] as const) })
  await audit(ctx, 'entity.created', row.id)
  return { id: row.id }
}

async function institutionOf(ctx: Parameters<WriteHandler>[0], body: Record<string, unknown>) {
  const id = v.optId(body, 'institutionId')
  if (id) {
    if (!await getInstitution(ctx.db, id)) throw notFound('Institution', 'institutionId')
    return id
  }
  const name = v.optText(body, 'institutionName', { max: 120 })
  if (!name) throw new WriteError(400, 'required', 'Required', 'institutionId')
  return (await ensureInstitution(ctx.db, name)).id
}

async function holderOf(ctx: Parameters<WriteHandler>[0], body: Record<string, unknown>) {
  const id = v.id(body, 'holderId')
  if (!await getEntity(ctx.db, id)) throw notFound('Holder', 'holderId')
  return id
}

/** The company a `company` account holds shares in: an existing company entity other than the holder, or none. */
async function companyOf(ctx: Parameters<WriteHandler>[0], body: Record<string, unknown>, reportingClass: string, holderId: string) {
  const id = v.optId(body, 'companyId')
  if (!id) return null
  if (reportingClass !== 'company') throw new WriteError(400, 'invalid', 'Only a company account links to a company', 'companyId')
  const company = await getEntity(ctx.db, id)
  if (!company) throw notFound('Company', 'companyId')
  if (company.kind !== 'company') throw new WriteError(400, 'invalid', 'Not a company', 'companyId')
  if (id === holderId) throw new WriteError(400, 'invalid', 'The holder cannot be the company itself', 'companyId')
  return id
}

/**
 * `savingsOnly` (D-0030): a cash account that never pays for anything, so cash flow does not need its statements.
 * Only a cash account has it; `false` is accepted for any class. Undefined when the body does not set it.
 */
function savingsOnlyOf(body: Record<string, unknown>, reportingClass: string): boolean | undefined {
  if (body.savingsOnly === undefined) return undefined
  const on = v.bool(body, 'savingsOnly')
  if (on && reportingClass !== 'cash') throw new WriteError(400, 'invalid', 'Only a cash account can be savings only', 'savingsOnly')
  return on
}

export const createAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, ACCOUNT_FIELDS)
  const currencies = v.list(body, 'currencies', { min: 1, max: 12 }).map((_, i, all) => v.currency(all as never, String(i)))
  const openedOn = v.date(body, 'openedOn')
  const maturityDate = v.optDate(body, 'maturityDate') ?? null
  if (maturityDate && maturityDate < openedOn) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'maturityDate')
  const holderEntityId = await holderOf(ctx, body)
  const reportingClass = v.oneOf(body, 'reportingClass', REPORTING_CLASSES)
  const companyEntityId = await companyOf(ctx, body, reportingClass, holderEntityId)
  const savingsOnly = savingsOnlyOf(body, reportingClass) ?? false
  const input = {
    name: v.text(body, 'name', { max: 120 }), type: v.text(body, 'type', { max: 60 }),
    holderEntityId, institutionId: await institutionOf(ctx, body),
    reportingClass, liquidityTier: v.oneOf(body, 'liquidityTier', LIQUIDITY_TIERS),
    freshnessDays: v.integer(body, 'freshnessDays', { min: 0, max: 3660 }), openedOn, maturityDate, companyEntityId,
    mode: v.oneOf(body, 'mode', VALUATION_MODES), currencies, savingsOnly,
  }
  const row = await insertAccount(ctx.db, input)
  await audit(ctx, 'account.created', row.id)
  return { id: row.id, slug: row.slug }
}

export const updateAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const current = await accountOf(ctx)
  const id = current.id
  const body = v.object(ctx.body, ACCOUNT_FIELDS.filter(f => f !== 'currencies'))
  const patch: Parameters<typeof patchAccount>[2] = {}
  if (body.name !== undefined) patch.name = v.text(body, 'name', { max: 120 })
  if (body.type !== undefined) patch.type = v.text(body, 'type', { max: 60 })
  if (body.holderId !== undefined) patch.holderEntityId = await holderOf(ctx, body)
  if (body.institutionId !== undefined || body.institutionName !== undefined) patch.institutionId = await institutionOf(ctx, body)
  if (body.reportingClass !== undefined) patch.reportingClass = v.oneOf(body, 'reportingClass', REPORTING_CLASSES)
  if (body.liquidityTier !== undefined) patch.liquidityTier = v.oneOf(body, 'liquidityTier', LIQUIDITY_TIERS)
  if (body.freshnessDays !== undefined) patch.freshnessDays = v.integer(body, 'freshnessDays', { min: 0, max: 3660 })
  if (body.openedOn !== undefined) patch.openedOn = v.date(body, 'openedOn')
  if (body.maturityDate !== undefined) patch.maturityDate = v.optDate(body, 'maturityDate') ?? null
  // The company link follows the class and the holder: it is dropped when the account stops being a company account.
  const reportingClass = patch.reportingClass ?? current.reportingClass
  const holderId = patch.holderEntityId ?? current.holderEntityId
  if (body.companyId !== undefined) patch.companyEntityId = await companyOf(ctx, body, reportingClass, holderId)
  else if (current.companyEntityId && reportingClass !== 'company') patch.companyEntityId = null
  else if (current.companyEntityId === holderId) throw new WriteError(400, 'invalid', 'The holder cannot be the company itself', 'holderId')
  // Savings only is a cash account's setting: it is dropped when the account stops being one.
  const savingsOnly = savingsOnlyOf(body, reportingClass)
  if (savingsOnly !== undefined) patch.savingsOnly = savingsOnly
  else if (current.savingsOnly && reportingClass !== 'cash') patch.savingsOnly = false
  const opened = patch.openedOn ?? current.openedOn
  if (current.closedOn && current.closedOn < opened) throw new WriteError(400, 'invalid_date', 'After the closing date', 'openedOn')
  const mode = body.mode === undefined ? undefined : v.oneOf(body, 'mode', VALUATION_MODES)
  const from = v.optDate(body, 'modeFrom') ?? localDate(ctx.now())
  if (mode && from < opened) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'modeFrom')
  // A new name moves the slug; the old one keeps leading here (D-0025).
  const row = await patchAccount(ctx.db, id, patch, mode ? { mode, from } : undefined)
  await audit(ctx, 'account.updated', id)
  return { id, slug: row.slug }
}

/**
 * PUT /api/entities/:id/ownership — a holder's share of a company, in percent (0 < percent ≤ 100). Company accounts
 * linked to the company are valued at book equity × this share. Returns the interest's id.
 */
export const setOwnership: WriteHandler<CreatedResponse> = async (ctx) => {
  const companyId = v.param(ctx.params, 'id')
  const company = await getEntity(ctx.db, companyId)
  if (!company) throw notFound('Company')
  if (company.kind !== 'company') throw new WriteError(400, 'invalid', 'Not a company', 'id')
  const body = v.object(ctx.body, ['holderId', 'percent'])
  const holderId = await holderOf(ctx, body)
  if (holderId === companyId) throw new WriteError(400, 'invalid', 'A company cannot own itself', 'holderId')
  const percent = new Decimal(v.decimal(body, 'percent', { positive: true }))
  if (percent.gt(100)) throw new WriteError(400, 'invalid_share', 'Must be at most 100 %', 'percent')
  if (percent.decimalPlaces() > 8) throw new WriteError(400, 'invalid_share', 'At most 8 decimals', 'percent')
  const result = await storeOwnership(ctx.db, { holderEntityId: holderId, entityId: companyId, share: percent.div(100).toFixed(), today: localDate(ctx.now()) })
  if (result.exceeded) throw new WriteError(409, 'share_exceeded', 'The owners together would hold more than 100 %', 'percent')
  if (result.changed) await audit(ctx, 'ownership.set', result.id)
  return { id: result.id }
}

export const closeAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const current = await accountOf(ctx)
  const id = current.id
  const body = v.object(ctx.body, ['closedOn'])
  const closedOn = v.optDate(body, 'closedOn') ?? localDate(ctx.now())
  if (closedOn < current.openedOn) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'closedOn')
  await patchAccount(ctx.db, id, { closedOn })
  await audit(ctx, 'account.closed', id)
  return { id }
}

export const reopenAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const { id } = await accountOf(ctx)
  v.object(ctx.body ?? {}, [])
  await patchAccount(ctx.db, id, { closedOn: null })
  await audit(ctx, 'account.reopened', id)
  return { id }
}

export const addPocket: WriteHandler<CreatedResponse> = async (ctx) => {
  const { id } = await accountOf(ctx)
  const body = v.object(ctx.body, ['currency'])
  const { pocket, created } = await ensurePocket(ctx.db, id, v.currency(body, 'currency'))
  if (created) await audit(ctx, 'pocket.created', pocket.id)
  return { id: pocket.id }
}
