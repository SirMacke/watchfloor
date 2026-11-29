import type Decimal from 'decimal.js'
import { byId, compareText, decimal, decimalString, Num, sum, ZERO } from './math'
import { movementFx, movementLines, isRecorded } from './movements'
import { normalizePolicy } from './policy'
import { effectiveMs, instantMs } from './time'
import type { AccountValuation, MonthValuation } from './valuation'
import type { AccountType, Currency, DecimalString, FlowType, FxRate, Month, Movement, ReportingPolicy } from './types'

export const waterfallLines = [
  'externalFlows', 'incomeAndPriceChange', 'fxTranslation', 'feesAndTax', 'revaluations',
  'internalTransfers', 'coverageChange', 'unexplained',
] as const
export type WaterfallLine = typeof waterfallLines[number]
export type WaterfallLines = Record<WaterfallLine, DecimalString>

export interface WaterfallInput {
  opening: MonthValuation
  closing: MonthValuation
  /** Movements; those booked after the opening cutoff and on or before the closing cutoff are used. */
  movements?: readonly Movement[]
  fxRates?: readonly FxRate[]
  policy?: ReportingPolicy
  /**
   * Accounts whose movements are complete for the period. On a priced account (brokerage, crypto, P2P) the change
   * not explained by flows is income/price change only when covered; otherwise it is unexplained.
   */
  flowCoverage?: readonly string[] | 'all'
}

export interface AccountWaterfall {
  accountId: string
  type: AccountType
  opening: DecimalString
  closing: DecimalString
  lines: WaterfallLines
  movementIds: string[]
}

export interface Waterfall {
  fromMonth: Month
  toMonth: Month
  opening: DecimalString
  closing: DecimalString
  lines: WaterfallLines
  accounts: AccountWaterfall[]
  /** True when either month is incomplete or a flow lacked FX. */
  incomplete: boolean
  /** opening + Σ lines = closing, exactly. */
  balanced: boolean
}

const flowBucket: Record<FlowType, WaterfallLine> = {
  income: 'externalFlows', spending: 'externalFlows', refund: 'externalFlows', transfer: 'externalFlows',
  contributionRepayment: 'externalFlows', debtPrincipal: 'externalFlows', investmentReallocation: 'externalFlows',
  interest: 'incomeAndPriceChange', dividend: 'incomeAndPriceChange',
  fee: 'feesAndTax', tax: 'feesAndTax', revaluation: 'revaluations',
}

function zeroLines(): Record<WaterfallLine, Decimal> {
  return Object.fromEntries(waterfallLines.map((line) => [line, ZERO])) as Record<WaterfallLine, Decimal>
}

function toStrings(lines: Record<WaterfallLine, Decimal>): WaterfallLines {
  return Object.fromEntries(waterfallLines.map((line) => [line, decimalString(lines[line])])) as WaterfallLines
}

interface Flow { accountId: string; currency: Currency; local: Decimal; base?: Decimal; bucket: WaterfallLine; movementId: string }

const known = (row: AccountValuation | undefined) => row !== undefined && row.state !== 'unknown' && row.state !== 'excluded'

/**
 * Opening → closing net worth (research/2026-11-26-planning-domain.md §2). Flows are translated at transaction FX;
 * between flows, local change × opening FX is the account's own change and closing local × ΔFX (plus the flows'
 * difference to opening FX) is FX translation. Own-account transfers land in `internalTransfers`, which nets to zero.
 *
 * Accrued interest (D-0030): the change of an account's accrued part is income as it accrues
 * (`incomeAndPriceChange`). When the bank pays it out, the interest movement adds to the same line and the accrued
 * part falls by what was paid, so the line holds only what was earned in the period: the payout is a
 * reclassification from accrued to balance, never income a second time.
 */
export function buildWaterfall(input: WaterfallInput): Waterfall {
  const { opening, closing } = input
  const policy = normalizePolicy({ ...input.policy, baseCurrency: closing.baseCurrency, timezone: closing.timezone })
  if (opening.baseCurrency !== closing.baseCurrency) throw new RangeError('Waterfall months must share a base currency')
  const from = instantMs(opening.cutoff)
  const to = instantMs(closing.cutoff)
  if (from >= to) throw new RangeError('The opening month must precede the closing month')
  const at = { effective: to, recorded: instantMs(closing.inputCutoff), timezone: policy.timezone }

  const openingById = new Map(opening.accounts.map((row) => [row.accountId, row]))
  const closingById = new Map(closing.accounts.map((row) => [row.accountId, row]))
  const accountIds = [...new Set([...openingById.keys(), ...closingById.keys()])].sort(compareText)
    .filter((id) => openingById.get(id)?.state !== 'excluded' && closingById.get(id)?.state !== 'excluded')
  const boundary = new Set(accountIds)
  const coverage = input.flowCoverage === 'all' ? boundary : new Set(input.flowCoverage ?? [])

  const movements = byId(input.movements).filter((row) => {
    const effective = effectiveMs(row.effectiveDate, policy.timezone)
    return effective > from && effective <= to && isRecorded(row, at)
  })
  const allLegs = byId(input.movements).filter((row) => isRecorded(row, at))
  const groupAccounts = new Map<string, Set<string>>()
  for (const leg of allLegs) {
    if (!leg.transferGroup) continue
    groupAccounts.set(leg.transferGroup, (groupAccounts.get(leg.transferGroup) ?? new Set()).add(leg.accountId))
  }

  let incomplete = !opening.complete || !closing.complete
  const flows: Flow[] = []
  const share = (accountId: string) => decimal((closingById.get(accountId) ?? openingById.get(accountId))?.ownershipShare ?? '0')
  for (const movement of movements) {
    if (!boundary.has(movement.accountId)) continue
    const fx = movementFx(movement, input.fxRates ?? [], policy, at.recorded)
    const counterparty = movement.counterpartyAccountId
    const internalGroup = movement.transferGroup !== undefined
      && [...(groupAccounts.get(movement.transferGroup) ?? [])].every((id) => boundary.has(id))
      && (groupAccounts.get(movement.transferGroup)?.size ?? 0) > 1
    const internalCounterparty = counterparty !== undefined && counterparty !== movement.accountId && boundary.has(counterparty)
    for (const line of movementLines(movement)) {
      if (line.amount.isZero()) continue
      // A reallocation inside one account (buying a holding with its own cash) moves no value across the account.
      if (line.flowType === 'investmentReallocation' && (!counterparty || counterparty === movement.accountId) && !internalGroup) continue
      const internal = (internalGroup && line.flowType === 'transfer') || internalCounterparty
      const bucket: WaterfallLine = internal ? 'internalTransfers' : flowBucket[line.flowType]
      const local = line.amount.times(share(movement.accountId))
      const flow: Flow = { accountId: movement.accountId, currency: movement.currency, local, bucket, movementId: movement.id }
      if (fx) flow.base = local.times(fx.rate)
      else incomplete = true
      flows.push(flow)
      // A counterparty without its own leg in the data gets the mirror flow, so both sides net to zero.
      if (internalCounterparty && !(movement.transferGroup && groupAccounts.get(movement.transferGroup)?.has(counterparty!))) {
        const mirrorLocal = line.amount.neg().times(share(counterparty!))
        const mirror: Flow = { accountId: counterparty!, currency: movement.currency, local: mirrorLocal, bucket: 'internalTransfers', movementId: movement.id }
        if (fx) mirror.base = mirrorLocal.times(fx.rate)
        flows.push(mirror)
      }
    }
  }

  const totals = zeroLines()
  const accounts: AccountWaterfall[] = []
  for (const accountId of accountIds) {
    const o = openingById.get(accountId)
    const c = closingById.get(accountId)
    const type = (c ?? o)!.type
    const b0 = decimal(o?.netWorthValue ?? '0')
    const b1 = decimal(c?.netWorthValue ?? '0')
    const lines = zeroLines()
    const own = flows.filter((flow) => flow.accountId === accountId)
    for (const flow of own) if (flow.base) lines[flow.bucket] = lines[flow.bucket].plus(flow.base)
    const flowBase = sum(own.flatMap((flow) => (flow.base ? [flow.base] : [])))
    const regular = known(o) && known(c) && !o!.flags.incomplete && !c!.flags.incomplete
      && decimal(o!.ownershipShare).eq(c!.ownershipShare) && own.every((flow) => flow.base)
    if (!regular) {
      lines.coverageChange = b1.minus(b0).minus(flowBase)
    } else {
      const sign = type === 'liability' ? -1 : 1
      const native = (row: AccountValuation) => new Map(row.native.map((entry) => [entry.currency, entry]))
      const n0 = native(o!)
      const n1 = native(c!)
      const currencies = [...new Set([...n0.keys(), ...n1.keys(), ...own.map((flow) => flow.currency)])].sort(compareText)
      let ownChange = ZERO
      let fxEffect = ZERO
      let accrual = ZERO
      for (const currency of currencies) {
        const l0 = decimal(n0.get(currency)?.amount ?? '0').times(sign)
        const l1 = decimal(n1.get(currency)?.amount ?? '0').times(sign)
        const accrued = decimal(n1.get(currency)?.accrued ?? '0').minus(decimal(n0.get(currency)?.accrued ?? '0')).times(sign)
        const currencyFlows = own.filter((flow) => flow.currency === currency)
        const fLocal = sum(currencyFlows.map((flow) => flow.local))
        const fBase = sum(currencyFlows.map((flow) => flow.base!))
        const rate1 = n1.get(currency)?.fxRate
        const rate0 = n0.get(currency)?.fxRate
        const txRate = currencyFlows.find((flow) => !flow.local.isZero())
        const f1 = rate1 ? decimal(rate1) : rate0 ? decimal(rate0) : txRate ? txRate.base!.div(txRate.local) : currency === policy.baseCurrency ? new Num(1) : ZERO
        const f0 = rate0 ? decimal(rate0) : f1
        accrual = accrual.plus(accrued.times(f0))
        ownChange = ownChange.plus(l1.minus(l0).minus(fLocal).minus(accrued).times(f0))
        fxEffect = fxEffect.plus(l1.times(f1.minus(f0))).plus(fLocal.times(f0).minus(fBase))
      }
      const bucket: WaterfallLine = type === 'companies' ? 'incomeAndPriceChange'
        : type === 'physical' ? 'revaluations'
          : (type === 'brokerage' || type === 'crypto' || type === 'p2p') && coverage.has(accountId) ? 'incomeAndPriceChange'
            : 'unexplained'
      lines[bucket] = lines[bucket].plus(ownChange)
      lines.incomeAndPriceChange = lines.incomeAndPriceChange.plus(accrual)
      lines.fxTranslation = lines.fxTranslation.plus(fxEffect)
      // Rounding inside FX products can leave a tiny remainder; keep the identity exact.
      const explained = sum(Object.values(lines))
      lines.unexplained = lines.unexplained.plus(b1.minus(b0).minus(explained))
    }
    for (const line of waterfallLines) totals[line] = totals[line].plus(lines[line])
    accounts.push({
      accountId, type, opening: decimalString(b0), closing: decimalString(b1), lines: toStrings(lines),
      movementIds: [...new Set(own.map((flow) => flow.movementId))].sort(compareText),
    })
  }

  // Funds in transit are own money between accounts: their change is part of internal transfers.
  const transitTotal = (valuation: MonthValuation) => sum(valuation.inTransit.flatMap((row) => (row.baseValue ? [decimal(row.baseValue)] : [])))
  totals.internalTransfers = totals.internalTransfers.plus(transitTotal(closing).minus(transitTotal(opening)))

  const openingWorth = decimal(opening.totals.netWorth)
  const closingWorth = decimal(closing.totals.netWorth)
  const balanced = openingWorth.plus(sum(Object.values(totals))).eq(closingWorth)
  return {
    fromMonth: opening.month, toMonth: closing.month,
    opening: decimalString(openingWorth), closing: decimalString(closingWorth),
    lines: toStrings(totals), accounts, incomplete, balanced,
  }
}
