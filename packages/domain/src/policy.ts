import { compareText, decimal, ONE, sum, ZERO } from './math'
import { DEFAULT_TIMEZONE, effectiveMs, eligible, instantMs } from './time'
import type { AsOf } from './time'
import type { AccountType, EffectiveDate, FxRate, Instant, OwnershipInterest, ReportingPolicy, SourceKind, SourcePrecedence } from './types'

/** Plan §5.2 default: manual override > statement > API/PSD2 > import > reconstructed > derived. */
export const DEFAULT_SOURCE_PRECEDENCE: SourcePrecedence = [
  'manualOverride', 'statement', ['api', 'psd2'], 'import', 'reconstructed', 'derived',
]

/** D-0010: cash 45 days, listed holdings 7 days. */
export const DEFAULT_FRESHNESS_DAYS: Record<AccountType, number> = {
  cash: 45, brokerage: 7, crypto: 7, p2p: 45, companies: 45, physical: 366, liability: 45,
}

export interface ClosePolicy {
  version: string
  baseCurrency: string
  timezone: string
  ownerIds?: readonly string[]
  sourcePrecedence: SourcePrecedence
  fxProviderPrecedence: readonly string[]
  fxMaxAgeDays: number
  freshnessLimitDays: Record<AccountType, number>
  guaranteedDeficit: 'contingent' | 'counted'
}

export function normalizePolicy(policy: ReportingPolicy = {}): ClosePolicy {
  const normalized: ClosePolicy = {
    version: policy.version ?? '1',
    baseCurrency: policy.baseCurrency ?? 'SEK',
    timezone: policy.timezone ?? DEFAULT_TIMEZONE,
    sourcePrecedence: policy.sourcePrecedence ?? DEFAULT_SOURCE_PRECEDENCE,
    fxProviderPrecedence: [...(policy.fxProviderPrecedence ?? ['riksbank', 'ecb', 'frankfurter'])],
    fxMaxAgeDays: policy.fxMaxAgeDays ?? 10,
    freshnessLimitDays: { ...DEFAULT_FRESHNESS_DAYS, ...policy.freshnessLimitDays },
    guaranteedDeficit: policy.guaranteedDeficit ?? 'contingent',
  }
  if (policy.ownerIds) normalized.ownerIds = [...new Set(policy.ownerIds)].sort(compareText)
  // Fail early on an unknown timezone.
  new Intl.DateTimeFormat('en', { timeZone: normalized.timezone })
  return normalized
}

/** Higher is better; unknown or missing kinds rank lowest. */
export function sourceRank(kind: SourceKind | undefined, precedence: SourcePrecedence): number {
  if (!kind) return -1
  const index = precedence.findIndex((tier) => typeof tier === 'string' ? tier === kind : tier.includes(kind))
  return index < 0 ? 0 : precedence.length - index
}

type Evidence = { id: string; effectiveDate: EffectiveDate; recordedAt: Instant; sourceKind?: SourceKind }

/**
 * Ascending order of preference (the winner sorts last): latest effective date, then source precedence,
 * then latest recorded-at, then id (plan §5.2).
 */
export function compareEvidence(a: Evidence, b: Evidence, timezone: string, precedence?: SourcePrecedence): number {
  const effective = effectiveMs(a.effectiveDate, timezone) - effectiveMs(b.effectiveDate, timezone)
  if (effective !== 0) return effective
  if (precedence) {
    const ranking = sourceRank(a.sourceKind, precedence) - sourceRank(b.sourceKind, precedence)
    if (ranking !== 0) return ranking
  }
  return instantMs(a.recordedAt) - instantMs(b.recordedAt) || compareText(a.id, b.id)
}

export function pickLatest<T extends Evidence>(rows: readonly T[], timezone: string, precedence?: SourcePrecedence): T | undefined {
  let best: T | undefined
  for (const row of rows) if (!best || compareEvidence(row, best, timezone, precedence) > 0) best = row
  return best
}

export interface ResolvedFx {
  /** Base currency per unit of the currency. */
  rate: ReturnType<typeof decimal>
  id?: string
  provider?: string
  effectiveDate?: EffectiveDate
}

/**
 * Latest rate on or before the cutoff from the most preferred provider that has one; either direction.
 * Returns undefined when no rate exists: callers must treat that as missing, never as 1.
 */
export function resolveFx(rates: readonly FxRate[], currency: string, policy: ClosePolicy, at: AsOf): ResolvedFx | undefined {
  if (currency === policy.baseCurrency) return { rate: ONE }
  const base = policy.baseCurrency
  const preference = policy.fxProviderPrecedence.map((provider) => provider.toLowerCase())
  const rank = (rate: FxRate) => {
    const index = preference.indexOf(rate.provider.toLowerCase())
    return index < 0 ? preference.length : index
  }
  const candidates = rates.filter((rate) =>
    ((rate.fromCurrency === currency && rate.toCurrency === base)
      || (rate.fromCurrency === base && rate.toCurrency === currency)) && eligible(rate, at))
  if (candidates.length === 0) return undefined
  const bestRank = Math.min(...candidates.map(rank))
  const quote = pickLatest(candidates.filter((rate) => rank(rate) === bestRank), at.timezone)!
  const scale = decimal(quote.rate)
  if (scale.lte(0)) throw new RangeError(`Invalid FX rate: ${quote.id}`)
  return {
    rate: quote.fromCurrency === currency ? scale : ONE.div(scale),
    id: quote.id, provider: quote.provider, effectiveDate: quote.effectiveDate,
  }
}

type Target = OwnershipInterest['target']

/**
 * The reporting owners' share of a target at an instant. The first target with a started interest decides,
 * so a share is applied once even when interests exist at several levels. Without interests the holder owns 100%.
 */
export function ownershipAt(
  interests: readonly OwnershipInterest[], targets: readonly Target[], holderId: string, effective: number, policy: ClosePolicy,
) {
  for (const target of targets) {
    const matching = interests.filter((row) => row.target.kind === target.kind && row.target.id === target.id)
    if (matching.length === 0) continue
    // Interests that start later do not count yet; once any has started, the target's own record decides.
    const started = matching.filter((row) => effectiveMs(row.effectiveFrom, policy.timezone) <= effective)
    if (started.length === 0) continue
    const active = started.filter((row) => row.effectiveTo === undefined || effective < effectiveMs(row.effectiveTo, policy.timezone))
    const byOwner = new Map<string, OwnershipInterest>()
    for (const row of active) {
      const previous = byOwner.get(row.ownerId)
      if (!previous || compareEvidence(
        { ...row, effectiveDate: row.effectiveFrom, recordedAt: '1970-01-01T00:00:00Z' },
        { ...previous, effectiveDate: previous.effectiveFrom, recordedAt: '1970-01-01T00:00:00Z' }, policy.timezone) > 0) {
        byOwner.set(row.ownerId, row)
      }
    }
    const shares = [...byOwner.values()].map((row) => {
      const share = decimal(row.share)
      if (share.lt(0) || share.gt(1)) throw new RangeError(`Invalid ownership share: ${row.id}`)
      return { row, share }
    })
    if (sum(shares.map(({ share }) => share)).gt(1)) throw new RangeError(`Ownership shares exceed one: ${target.id}`)
    return sum(shares.filter(({ row }) => !policy.ownerIds || policy.ownerIds.includes(row.ownerId)).map(({ share }) => share))
  }
  return !policy.ownerIds || policy.ownerIds.includes(holderId) ? ONE : ZERO
}
