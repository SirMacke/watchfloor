import { byId, decimalString, nonnegative, Num, ONE, positive, sum, ZERO } from './math'
import { compareEvidence, normalizePolicy, ownershipAt } from './policy'
import type { ClosePolicy } from './policy'
import { addMonths, daysBetween, effectiveDay, effectiveMs, eligible, instantMs, lastDayOfMonth } from './time'
import type { AsOf } from './time'
import type { Asset, AssetEvent, Depreciation, Instant, OwnershipInterest, ReportingPolicy } from './types'

interface Lot {
  date: string
  quantity: ReturnType<typeof positive>
  unitCost: ReturnType<typeof positive>
}

type Mark = { event: AssetEvent; unitValue: ReturnType<typeof positive> }
type Disposal = {
  eventId: string
  movementId?: string
  quantity: string
  basis: string
  proceeds: string
  realisedGain: string
  ownedRealisedGain: string
}

export interface PhysicalAssetValue {
  assetId: string
  currency: string
  quantity: string
  carryingValue: string
  insuranceReceivable: string
  acquisitionBasis: string
  ownershipShare: string
  ownedValue: string
  realisedGain: string
  ownedRealisedGain: string
  writeOffBasis: string
  settledInsurance: string
  disposals: readonly Disposal[]
  eventIds: readonly string[]
  latestValuationDate?: string
  estimated: boolean
}

function elapsedMonths(start: string, end: string) {
  const startMonth = start.slice(0, 7)
  const day = Number(start.slice(8))
  const anniversary = (month: string) => `${month}-${String(Math.min(day, Number(lastDayOfMonth(month).slice(8)))).padStart(2, '0')}`
  let months = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12
    + Number(end.slice(5, 7)) - Number(start.slice(5, 7))
  if (end < anniversary(addMonths(startMonth, months))) months -= 1
  const previous = anniversary(addMonths(startMonth, months))
  const next = anniversary(addMonths(startMonth, months + 1))
  return new Num(months).plus(new Num(daysBetween(previous, end)).div(daysBetween(previous, next)))
}

function depreciate(lot: Lot, rule: Depreciation, date: string) {
  const months = elapsedMonths(lot.date, date)
  const floor = Num.min(lot.unitCost, nonnegative(rule.floorPerUnit ?? '0'))
  if (rule.method === 'straightLine') {
    if (!Number.isInteger(rule.usefulLifeMonths) || rule.usefulLifeMonths <= 0) {
      throw new RangeError('Useful life must be a positive number of months')
    }
    return Num.max(floor, lot.unitCost.minus(lot.unitCost.minus(floor).times(months.div(rule.usefulLifeMonths))))
  }
  const rate = nonnegative(rule.annualRate)
  if (rate.gt(1)) throw new RangeError('The depreciation rate must be at most one')
  if (months.isZero()) return lot.unitCost
  const value = lot.unitCost.times(ONE.minus(rate).pow(months.div(12)))
  return Num.max(floor, value)
}

function median(values: readonly string[]) {
  const sorted = values.map(nonnegative).sort((a, b) => a.comparedTo(b))
  const index = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[index]! : sorted[index - 1]!.plus(sorted[index]!).div(2)
}

export function valueAsset(
  asset: Asset, events: readonly AssetEvent[], options: {
    cutoff: Instant; inputCutoff: Instant; policy?: ReportingPolicy; ownershipInterests?: readonly OwnershipInterest[]
  },
): PhysicalAssetValue {
  const policy = normalizePolicy(options.policy)
  const at = { effective: instantMs(options.cutoff), recorded: instantMs(options.inputCutoff), timezone: policy.timezone }
  return assetAt(asset, events, options.ownershipInterests ?? [], policy, at)
}

export function assetAt(
  asset: Asset, events: readonly AssetEvent[], interests: readonly OwnershipInterest[], policy: ClosePolicy, at: AsOf,
): PhysicalAssetValue {
  const targets: OwnershipInterest['target'][] = [
    { kind: 'asset', id: asset.id }, { kind: 'account', id: asset.accountId }, { kind: 'entity', id: asset.holderId },
  ]
  const share = (cutoff: number) => ownershipAt(interests, targets, asset.holderId, cutoff, policy)
  const priority: Record<AssetEvent['kind'], number> = {
    buy: 0, valuation: 1, comps: 1, disposal: 2, writeOff: 2, insuranceClaim: 3, settlement: 4,
  }
  const timeline = byId(events).filter((event) => event.assetId === asset.id && eligible(event, at))
    .sort((a, b) => effectiveMs(a.effectiveDate, at.timezone) - effectiveMs(b.effectiveDate, at.timezone)
      || priority[a.kind] - priority[b.kind] || compareEvidence(a, b, at.timezone))
  const lots: Lot[] = []
  const claims = new Map<string, ReturnType<typeof nonnegative>>()
  const disposals: Disposal[] = []
  const eventIds: string[] = []
  let mark: Mark | undefined
  let lastValuation: AssetEvent | undefined
  let writeOffBasis = ZERO
  let settledInsurance = ZERO
  const seen = new Set<string>()
  for (const event of timeline) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    eventIds.push(event.id)
    if (event.kind === 'buy') {
      const quantity = positive(event.quantity)
      lots.push({ date: effectiveDay(event.effectiveDate, at.timezone), quantity, unitCost: nonnegative(event.cost).div(quantity) })
      lastValuation = event
    } else if (event.kind === 'valuation' || event.kind === 'comps') {
      if (event.kind === 'comps' && !event.unitValues.length) continue
      mark = { event, unitValue: event.kind === 'valuation' ? nonnegative(event.unitValue) : median(event.unitValues) }
      lastValuation = event
    } else if (event.kind === 'disposal' || event.kind === 'writeOff') {
      const available = sum(lots.map((lot) => lot.quantity))
      const quantity = event.quantity === undefined ? available : positive(event.quantity)
      if (quantity.gt(available) || quantity.isZero()) throw new RangeError(`Invalid asset disposal quantity: ${event.id}`)
      let remaining = quantity
      let basis = ZERO
      for (const lot of lots) {
        const removed = Num.min(lot.quantity, remaining)
        basis = basis.plus(removed.times(lot.unitCost))
        lot.quantity = lot.quantity.minus(removed)
        remaining = remaining.minus(removed)
        if (remaining.isZero()) break
      }
      if (event.kind === 'disposal') {
        const proceeds = nonnegative(event.netProceeds)
        const gain = proceeds.minus(basis)
        disposals.push({
          eventId: event.id, movementId: event.movementId, quantity: decimalString(quantity),
          basis: decimalString(basis), proceeds: decimalString(proceeds), realisedGain: decimalString(gain),
          ownedRealisedGain: decimalString(gain.times(share(effectiveMs(event.effectiveDate, at.timezone)))),
        })
      } else {
        writeOffBasis = writeOffBasis.plus(basis)
      }
    } else if (event.kind === 'insuranceClaim') {
      claims.set(event.id, nonnegative(event.amount))
    } else {
      const claim = claims.get(event.claimId)
      if (!claim) throw new RangeError(`Unknown insurance claim: ${event.claimId}`)
      const amount = nonnegative(event.amount)
      claims.set(event.claimId, event.final ? ZERO : Num.max(0, claim.minus(amount)))
      settledInsurance = settledInsurance.plus(amount)
    }
  }
  const day = effectiveDay(new Date(at.effective).toISOString(), at.timezone)
  const markDay = mark && effectiveDay(mark.event.effectiveDate, at.timezone)
  let estimated = false
  const carryingValue = sum(lots.filter((lot) => lot.quantity.gt(0)).map((lot) => {
    if (mark && markDay! >= lot.date) {
      estimated ||= mark.event.kind === 'comps'
      return lot.quantity.times(mark.unitValue)
    }
    estimated = true
    return lot.quantity.times(asset.depreciation ? depreciate(lot, asset.depreciation, day) : lot.unitCost)
  }))
  const insuranceReceivable = sum(claims.values())
  const ownershipShare = share(at.effective)
  return {
    assetId: asset.id, currency: asset.currency, quantity: decimalString(sum(lots.map((lot) => lot.quantity))),
    carryingValue: decimalString(carryingValue), insuranceReceivable: decimalString(insuranceReceivable),
    acquisitionBasis: decimalString(sum(lots.map((lot) => lot.quantity.times(lot.unitCost)))),
    ownershipShare: decimalString(ownershipShare), ownedValue: decimalString(carryingValue.plus(insuranceReceivable).times(ownershipShare)),
    realisedGain: decimalString(sum(disposals.map((row) => new Num(row.realisedGain)))),
    ownedRealisedGain: decimalString(sum(disposals.map((row) => new Num(row.ownedRealisedGain)))),
    writeOffBasis: decimalString(writeOffBasis), settledInsurance: decimalString(settledInsurance),
    disposals, eventIds, latestValuationDate: lastValuation?.effectiveDate, estimated,
  }
}
