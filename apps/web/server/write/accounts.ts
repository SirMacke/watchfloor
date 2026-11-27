import {
  createAccount as insertAccount, createEntity as insertEntity, ensureInstitution, ensurePocket, getAccount, getEntity, getInstitution,
  updateAccount as patchAccount,
} from '@watchfloor/db'
import { LIQUIDITY_TIERS, REPORTING_CLASSES, VALUATION_MODES, type CreatedResponse } from '../../shared/types/write'
import { audit, localDate, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

const ACCOUNT_FIELDS = ['name', 'type', 'holderId', 'institutionId', 'institutionName', 'reportingClass', 'liquidityTier', 'freshnessDays',
  'openedOn', 'maturityDate', 'mode', 'currencies', 'modeFrom'] as const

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

export const createAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const body = v.object(ctx.body, ACCOUNT_FIELDS)
  const currencies = v.list(body, 'currencies', { min: 1, max: 12 }).map((_, i, all) => v.currency(all as never, String(i)))
  const openedOn = v.date(body, 'openedOn')
  const maturityDate = v.optDate(body, 'maturityDate') ?? null
  if (maturityDate && maturityDate < openedOn) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'maturityDate')
  const input = {
    name: v.text(body, 'name', { max: 120 }), type: v.text(body, 'type', { max: 60 }),
    holderEntityId: await holderOf(ctx, body), institutionId: await institutionOf(ctx, body),
    reportingClass: v.oneOf(body, 'reportingClass', REPORTING_CLASSES), liquidityTier: v.oneOf(body, 'liquidityTier', LIQUIDITY_TIERS),
    freshnessDays: v.integer(body, 'freshnessDays', { min: 0, max: 3660 }), openedOn, maturityDate,
    mode: v.oneOf(body, 'mode', VALUATION_MODES), currencies,
  }
  const row = await insertAccount(ctx.db, input)
  await audit(ctx, 'account.created', row.id)
  return { id: row.id }
}

export const updateAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  const current = await getAccount(ctx.db, id)
  if (!current) throw notFound('Account')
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
  const opened = patch.openedOn ?? current.openedOn
  if (current.closedOn && current.closedOn < opened) throw new WriteError(400, 'invalid_date', 'After the closing date', 'openedOn')
  const mode = body.mode === undefined ? undefined : v.oneOf(body, 'mode', VALUATION_MODES)
  const from = v.optDate(body, 'modeFrom') ?? localDate(ctx.now())
  if (mode && from < opened) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'modeFrom')
  await patchAccount(ctx.db, id, patch, mode ? { mode, from } : undefined)
  await audit(ctx, 'account.updated', id)
  return { id }
}

export const closeAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  const current = await getAccount(ctx.db, id)
  if (!current) throw notFound('Account')
  const body = v.object(ctx.body, ['closedOn'])
  const closedOn = v.optDate(body, 'closedOn') ?? localDate(ctx.now())
  if (closedOn < current.openedOn) throw new WriteError(400, 'invalid_date', 'Before the opening date', 'closedOn')
  await patchAccount(ctx.db, id, { closedOn })
  await audit(ctx, 'account.closed', id)
  return { id }
}

export const reopenAccount: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  if (!await getAccount(ctx.db, id)) throw notFound('Account')
  v.object(ctx.body ?? {}, [])
  await patchAccount(ctx.db, id, { closedOn: null })
  await audit(ctx, 'account.reopened', id)
  return { id }
}

export const addPocket: WriteHandler<CreatedResponse> = async (ctx) => {
  const id = v.param(ctx.params, 'id')
  if (!await getAccount(ctx.db, id)) throw notFound('Account')
  const body = v.object(ctx.body, ['currency'])
  const { pocket, created } = await ensurePocket(ctx.db, id, v.currency(body, 'currency'))
  if (created) await audit(ctx, 'pocket.created', pocket.id)
  return { id: pocket.id }
}
