import { compareText, decimal, ONE, sum, ZERO } from './math'
import { DEFAULT_TIMEZONE, effectiveMs, instantMs } from './time'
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

interface IndexedRate { rate: FxRate; effective: number; recorded: number; provider: string }
interface PairRates {
  /** Newest effective date first. */
  rows: IndexedRate[]
  /** Per provider precedence: the best rank of `rows[i..]`, so a lookup knows when nothing older can win. */
  floors: Map<string, number[]>
}
interface FxIndex { length: number; pairs: Map<string, FxRate[]>; prepared: Map<string, PairRates> }
const fxIndexes = new WeakMap<readonly FxRate[], FxIndex>()
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

/**
 * The rates of one currency pair (either direction) with their instants resolved, newest effective date first,
 * kept per rate list and timezone. A real history (tens of thousands of daily rates) is then grouped and sorted
 * once instead of scanned on every lookup. The list is keyed by identity; a changed length (rows pushed after a
 * lookup) rebuilds the index.
 */
function pairRates(rates: readonly FxRate[], a: string, b: string, timezone: string): PairRates {
  let index = fxIndexes.get(rates)
  if (!index || index.length !== rates.length) {
    const pairs = new Map<string, FxRate[]>()
    for (const rate of rates) {
      const key = pairKey(rate.fromCurrency, rate.toCurrency)
      const list = pairs.get(key)
      if (list) list.push(rate)
      else pairs.set(key, [rate])
    }
    index = { length: rates.length, pairs, prepared: new Map() }
    fxIndexes.set(rates, index)
  }
  const key = `${timezone}|${pairKey(a, b)}`
  let prepared = index.prepared.get(key)
  if (!prepared) {
    const rows = (index.pairs.get(pairKey(a, b)) ?? []).map((rate) => ({
      rate, effective: effectiveMs(rate.effectiveDate, timezone),
      recorded: rate.recordedAt === undefined ? -Infinity : instantMs(rate.recordedAt),
      provider: rate.provider.toLowerCase(),
    })).sort((x, y) => y.effective - x.effective)
    prepared = { rows, floors: new Map() }
    index.prepared.set(key, prepared)
  }
  return prepared
}

/**
 * Latest rate on or before the cutoff from the most preferred provider that has one; either direction.
 * Returns undefined when no rate exists: callers must treat that as missing, never as 1.
 */
export function resolveFx(rates: readonly FxRate[], currency: string, policy: ClosePolicy, at: AsOf): ResolvedFx | undefined {
  if (currency === policy.baseCurrency) return { rate: ONE }
  const base = policy.baseCurrency
  const preference = policy.fxProviderPrecedence.map((provider) => provider.toLowerCase())
  const rank = (provider: string) => {
    const index = preference.indexOf(provider)
    return index < 0 ? preference.length : index
  }
  const { rows, floors } = pairRates(rates, currency, base, at.timezone)
  const precedence = preference.join('|')
  let floor = floors.get(precedence)
  if (!floor) {
    floor = new Array<number>(rows.length)
    let best = Infinity
    for (let i = rows.length - 1; i >= 0; i--) floor[i] = best = Math.min(best, rank(rows[i]!.provider))
    floors.set(precedence, floor)
  }
  // First row on or before the cutoff.
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (rows[middle]!.effective > at.effective) low = middle + 1
    else high = middle
  }
  // The most preferred provider with any eligible rate wins, then its latest effective date; `pickLatest` breaks
  // ties on that date (recorded-at, then id), exactly as over the whole list. Walking newest first, the first row
  // of a better rank is that rank's latest; the walk stops once no older row can have a better rank.
  let bestRank = Infinity
  let latest = -Infinity
  let tied: FxRate[] = []
  for (let i = low; i < rows.length; i++) {
    const row = rows[i]!
    if (row.effective < latest && floor[i]! >= bestRank) break
    if (row.recorded > at.recorded) continue
    const ranked = rank(row.provider)
    if (ranked < bestRank) { bestRank = ranked; latest = row.effective; tied = [row.rate] }
    else if (ranked === bestRank && row.effective === latest) tied.push(row.rate)
  }
  if (tied.length === 0) return undefined
  const quote = pickLatest(tied, at.timezone)!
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
