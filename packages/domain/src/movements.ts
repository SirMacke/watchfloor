import type Decimal from 'decimal.js'
import { byId, decimal, sum, ZERO } from './math'
import { resolveFx } from './policy'
import type { ClosePolicy, ResolvedFx } from './policy'
import { effectiveMs, instantMs } from './time'
import type { AsOf } from './time'
import type { FlowType, FxRate, Movement, MovementSplit, SpendingCategory } from './types'

export interface MovementLine {
  movement: Movement
  amount: Decimal
  flowType: FlowType
  category: SpendingCategory
  tags: string[]
}

/** A movement as its split lines (one line when unsplit). Splits must sum to the movement amount. */
export function movementLines(movement: Movement): MovementLine[] {
  const amount = decimal(movement.amount)
  const splits: readonly MovementSplit[] = movement.splits?.length ? movement.splits : [{ amount: movement.amount }]
  const lines = splits.map((split) => ({
    movement,
    amount: decimal(split.amount),
    flowType: split.flowType ?? movement.flowType,
    category: split.category ?? movement.category ?? 'unclassified',
    tags: [...new Set([...(movement.tags ?? []), ...(split.tags ?? [])])].sort(),
  }))
  if (!sum(lines.map((line) => line.amount)).eq(amount)) {
    throw new RangeError(`Movement splits do not sum to the amount: ${movement.id}`)
  }
  return lines
}

export function isRecorded(movement: Movement, at: AsOf): boolean {
  return movement.recordedAt === undefined || instantMs(movement.recordedAt) <= at.recorded
}

/** Movements booked in (after, at.effective] and recorded by the input cutoff, in id order. */
export function bookedMovements(movements: readonly Movement[], at: AsOf, after = -Infinity): Movement[] {
  return byId(movements).filter((movement) => {
    const effective = effectiveMs(movement.effectiveDate, at.timezone)
    return effective > after && effective <= at.effective && isRecorded(movement, at)
  })
}

/** Exact transaction FX when given, else the rate on the movement date. Undefined means missing, never 1. */
export function movementFx(movement: Movement, rates: readonly FxRate[], policy: ClosePolicy, recorded: number): ResolvedFx | undefined {
  if (movement.currency !== policy.baseCurrency && movement.transactionFx?.baseCurrency === policy.baseCurrency) {
    const rate = decimal(movement.transactionFx.rate)
    if (rate.lte(0)) throw new RangeError(`Invalid transaction FX: ${movement.id}`)
    return { rate }
  }
  return resolveFx(rates, movement.currency, policy, {
    effective: effectiveMs(movement.effectiveDate, policy.timezone), recorded, timezone: policy.timezone,
  })
}

/**
 * Transfer legs between own accounts where some legs book on or before the cutoff and the others after it.
 * The booked side's counter-amount is cash in transit at the cutoff, so a transfer across month-end leaves
 * net worth unchanged (plan §5.1 movement, §15.6 M1).
 */
export function transfersInTransit(movements: readonly Movement[], accountIds: ReadonlySet<string>, at: AsOf) {
  const groups = new Map<string, Movement[]>()
  for (const movement of byId(movements)) {
    if (!movement.transferGroup || !isRecorded(movement, at)) continue
    groups.set(movement.transferGroup, [...(groups.get(movement.transferGroup) ?? []), movement])
  }
  const results: { id: string; accountId: string; currency: string; amount: Decimal; movementIds: string[] }[] = []
  for (const [id, legs] of [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!legs.every((leg) => accountIds.has(leg.accountId))) continue
    const booked = legs.filter((leg) => effectiveMs(leg.effectiveDate, at.timezone) <= at.effective)
    const pending = legs.filter((leg) => effectiveMs(leg.effectiveDate, at.timezone) > at.effective)
    if (booked.length === 0 || pending.length === 0) continue
    const balances = new Map<string, { accountId: string; currency: string; amount: Decimal }>()
    for (const leg of booked) {
      const amount = sum(movementLines(leg).filter((line) => line.flowType === 'transfer').map((line) => line.amount))
      const key = `${leg.accountId}\u0000${leg.currency}`
      const entry = balances.get(key)
      balances.set(key, { accountId: leg.accountId, currency: leg.currency, amount: (entry?.amount ?? ZERO).minus(amount) })
    }
    for (const entry of balances.values()) {
      if (entry.amount.isZero()) continue
      results.push({ id, ...entry, movementIds: booked.map((row) => row.id) })
    }
  }
  return results
}
