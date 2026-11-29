import { createHash } from 'node:crypto'
import Decimal from 'decimal.js'
import { accountModeAt, accountPockets, ensureInstrument, ensurePocket, insertManualObservations, insertPrice, type NewObservation } from '@watchfloor/db'
import type { ValueResult } from '../../shared/types/write'
import { accountOf } from './accounts'
import { audit, closePolicy, localDate, localMonth, monthEndDate, type WriteHandler } from './context'
import { WriteError } from './errors'
import * as v from './validate'

/** Manual values are statement evidence read by the owner; this scope keeps them apart from imports. */
export const MANUAL_SCOPE = 'manual'
const sha = (parts: (string | null | undefined)[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const isZero = (value: string) => Number(value) === 0

/**
 * POST /api/accounts/:id/values — one month's value for an account: a total balance (mode `total`), or pocket
 * balances and holdings (mode `components`). Deterministic fingerprints make a re-submission a no-op; a different
 * value for the same date is stored as a correction (`revision_of`), never an edit.
 *
 * A cash account in mode `total` may send `accrued` beside `balance`: interest the bank has added up but not paid
 * out yet. `balance` is then what can be withdrawn, the account's value is `balance + accrued`, and the stored row
 * keeps that value as its amount with the accrued part named (D-0030). Without `accrued` nothing changes.
 */
export const enterValue: WriteHandler<ValueResult> = async (ctx) => {
  const account = await accountOf(ctx)
  const id = account.id
  const body = v.object(ctx.body, ['month', 'date', 'balance', 'accrued', 'currency', 'pockets', 'holdings', 'complete', 'note'])
  const month = v.month(body, 'month')
  const today = localDate(ctx.now())
  const date = v.optDate(body, 'date') ?? (month === localMonth(ctx.now()) ? today : monthEndDate(month))
  if (date.slice(0, 7) !== month) throw new WriteError(400, 'invalid_date', 'Outside the month', 'date')
  if (date > today) throw new WriteError(400, 'invalid_date', 'In the future', 'date')
  if (date < account.openedOn) throw new WriteError(400, 'invalid_date', 'Before the account opened', 'date')
  if (account.closedOn && date > account.closedOn) throw new WriteError(400, 'invalid_date', 'After the account closed', 'date')
  const note = v.optText(body, 'note', { max: 300 }) ?? null
  const mode = await accountModeAt(ctx.db, id, date) ?? 'total'
  const recordedAt = ctx.now().toISOString()
  const base = { accountId: id, effectiveDate: date, recordedAt, sourceKind: 'statement' as const, sourceScope: MANUAL_SCOPE,
    confidence: 'reported', reason: note }
  const rows: NewObservation[] = []
  let prices = 0

  if (mode === 'total') {
    if (body.pockets !== undefined || body.holdings !== undefined) throw new WriteError(400, 'mode', 'This account takes one balance', 'balance')
    const balance = v.decimal(body, 'balance')
    // Interest earned and not yet paid out (D-0030): beside the balance, so the value is the two together.
    const given = body.accrued === undefined || body.accrued === null || body.accrued === '' ? '0' : v.decimal(body, 'accrued', { nonNegative: true })
    const accrued = isZero(given) ? null : new Decimal(given).toFixed()
    if (accrued && account.reportingClass !== 'cash') {
      throw new WriteError(400, 'mode', 'Only cash and savings accounts carry accrued interest', 'accrued')
    }
    const amount = accrued ? new Decimal(balance).plus(accrued).toFixed() : balance
    const pockets = await accountPockets(ctx.db, id)
    const unit = v.optCurrency(body, 'currency') ?? pockets[0]?.currency ?? closePolicy().baseCurrency!
    if (account.reportingClass === 'liability' && Number(amount) < 0) {
      throw new WriteError(400, 'invalid_amount', 'Enter the outstanding debt as a positive amount', 'balance')
    }
    // Without an accrued part the fingerprint is what it always was, so re-sending an older value stays a no-op.
    rows.push({ ...base, scope: 'account_total', unit, amount: isZero(amount) ? null : amount, accrued: isZero(amount) ? null : accrued,
      status: isZero(amount) ? 'explicit_zero' : 'value',
      sourceFingerprint: sha(['manual', id, 'account', date, amount, unit, ...(accrued ? ['accrued', accrued] : [])]) })
  } else {
    if (body.balance !== undefined) throw new WriteError(400, 'mode', 'This account takes pockets and holdings', 'pockets')
    if (body.accrued !== undefined) throw new WriteError(400, 'mode', 'Accrued interest goes with one balance', 'accrued')
    const pocketInput = v.list(body, 'pockets', { max: 20 }).map((item, i) => {
      const p = v.object(item, ['currency', 'amount'], `pockets.${i}`)
      return { currency: v.currency(p, 'currency'), amount: v.decimal(p, 'amount') }
    })
    const holdingInput = v.list(body, 'holdings', { max: 200 }).map((item, i) => {
      const h = v.object(item, ['symbol', 'name', 'kind', 'quantity', 'price', 'priceCurrency'], `holdings.${i}`)
      return {
        symbol: v.text(h, 'symbol', { max: 30 }).toUpperCase(), name: v.optText(h, 'name', { max: 120 }),
        kind: v.optOneOf(h, 'kind', ['security', 'fund', 'token', 'claim'] as const) ?? 'security',
        quantity: v.decimal(h, 'quantity', { nonNegative: true }), price: h.price === undefined || h.price === '' ? undefined : v.decimal(h, 'price', { nonNegative: true }),
        priceCurrency: v.optCurrency(h, 'priceCurrency') ?? closePolicy().baseCurrency!,
      }
    })
    if (!pocketInput.length && !holdingInput.length) throw new WriteError(400, 'required', 'Enter at least one pocket or holding', 'pockets')
    const seen = new Set<string>()
    for (const key of [...pocketInput.map(p => 'p:' + p.currency), ...holdingInput.map(h => 'h:' + h.symbol + ':' + h.priceCurrency)]) {
      if (seen.has(key)) throw new WriteError(400, 'duplicate', 'Listed twice', key.startsWith('p:') ? 'pockets' : 'holdings')
      seen.add(key)
    }
    const complete = v.bool(body, 'complete', true)
    // A complete set is atomic: every component carries the set id, so changing one value re-records the whole set.
    const setId = complete ? 'manual:' + sha([id, date, ...pocketInput.map(p => `${p.currency}=${p.amount}`),
      ...holdingInput.map(h => `${h.symbol}=${h.quantity}`)]).slice(0, 32) : null
    const set = setId ? { snapshotSetId: setId, complete: true } : {}
    for (const p of pocketInput) {
      const { pocket } = await ensurePocket(ctx.db, id, p.currency)
      rows.push({ ...base, ...set, scope: 'pocket', pocketId: pocket.id, unit: p.currency, amount: isZero(p.amount) ? null : p.amount,
        status: isZero(p.amount) ? 'explicit_zero' : 'value', sourceFingerprint: sha(['manual', id, 'pocket', p.currency, date, p.amount, setId]) })
    }
    for (const h of holdingInput) {
      const instrument = await ensureInstrument(ctx.db, { symbol: h.symbol, name: h.name ?? h.symbol, kind: h.kind, quoteUnit: h.priceCurrency })
      rows.push({ ...base, ...set, scope: 'position', instrumentId: instrument.id, unit: h.symbol, quantity: isZero(h.quantity) ? null : h.quantity,
        status: isZero(h.quantity) ? 'explicit_zero' : 'value', sourceFingerprint: sha(['manual', id, 'position', instrument.id, date, h.quantity, setId]) })
      if (h.price !== undefined && await insertPrice(ctx.db, { instrumentId: instrument.id, effectiveDate: date, provider: 'manual',
        unit: h.priceCurrency, amount: h.price, recordedAt })) prices++
    }
  }
  const result = await insertManualObservations(ctx.db, rows)
  if (result.inserted || prices) await audit(ctx, result.corrections ? 'observation.corrected' : 'observation.entered', id)
  return { ...result, prices }
}
