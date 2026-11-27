import { contentHash } from './hash'
import { byId, compareText } from './math'
import { normalizePolicy } from './policy'
import type { ClosePolicy } from './policy'
import { asOf, effectiveMs, eligible } from './time'
import { valueMonth } from './valuation'
import type { MonthValuation } from './valuation'
import type { CloseInput, Instant, Month, ReportingPolicy, ValuationData } from './types'

/**
 * An immutable month close (plan §5.3): pinned inputs, the normalized policy (with its version) and the results.
 * `contentHash` covers month, input cutoff, policy, inputs and results; metadata (reason, createdAt) is not hashed.
 */
export interface CloseRevision {
  readonly id: string
  readonly month: Month
  readonly revision: number
  readonly inputCutoff: Instant
  readonly policy: ClosePolicy
  readonly inputs: ValuationData
  readonly results: MonthValuation
  readonly contentHash: string
  readonly supersedes?: string
  readonly reason?: string
  readonly createdAt?: Instant
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const item of Object.values(value)) deepFreeze(item)
  }
  return value
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * The subset of `data` the close can see: entities in full, dated rows that are eligible at the cutoff, and the
 * transfer legs needed for funds in transit. Replaying on this subset gives the same result as the full data.
 */
export function pinInputs(data: ValuationData, month: Month, inputCutoff: Instant, policy: ClosePolicy): ValuationData {
  const at = asOf(month, inputCutoff, policy.timezone)
  const recorded = (row: { recordedAt?: Instant }) => row.recordedAt === undefined || Date.parse(row.recordedAt) <= at.recorded
  const transitGroups = new Set((data.movements ?? []).filter((row) => row.transferGroup && recorded(row)
    && effectiveMs(row.effectiveDate, policy.timezone) <= at.effective).map((row) => row.transferGroup!))
  const pinned: ValuationData = {
    accounts: byId(data.accounts),
    entities: byId(data.entities),
    pockets: byId(data.pockets),
    instruments: byId(data.instruments),
    ownershipInterests: byId(data.ownershipInterests).filter((row) => effectiveMs(row.effectiveFrom, policy.timezone) <= at.effective),
    observations: byId(data.observations).filter((row) => eligible(row, at)),
    snapshotSets: byId(data.snapshotSets).filter((row) => eligible(row, at)),
    prices: byId(data.prices).filter((row) => eligible(row, at)),
    fxRates: byId(data.fxRates).filter((row) => eligible(row, at)),
    companyStatements: byId(data.companyStatements).filter((row) => row.month <= month && eligible(row, at)),
    guarantees: byId(data.guarantees).filter((row) => eligible(row, at)),
    assets: byId(data.assets),
    assetEvents: byId(data.assetEvents).filter((row) => eligible(row, at)),
    movements: byId(data.movements).filter((row) => row.transferGroup !== undefined && transitGroups.has(row.transferGroup) && recorded(row)),
  }
  return clone(pinned)
}

function hashOf(parts: Pick<CloseRevision, 'month' | 'inputCutoff' | 'policy' | 'inputs' | 'results'>): string {
  return contentHash({ month: parts.month, inputCutoff: parts.inputCutoff, policy: parts.policy, inputs: parts.inputs, results: parts.results })
}

export interface CloseOptions {
  /** The revision this one replaces; required with a reason for every revision after the first. */
  supersedes?: CloseRevision
  reason?: string
  createdAt?: Instant
}

/** Close a month into an immutable revision. */
export function closeMonth(input: CloseInput, options: CloseOptions = {}): CloseRevision {
  const policy = normalizePolicy(input.policy)
  const previous = options.supersedes
  if (previous) {
    if (previous.month !== input.month) throw new RangeError('A revision can only supersede a revision of the same month')
    if (!options.reason?.trim()) throw new RangeError('A superseding revision needs a reason')
    if (Date.parse(input.inputCutoff) < Date.parse(previous.inputCutoff)) throw new RangeError('A superseding revision cannot move the input cutoff back')
  }
  const inputs = pinInputs(input.data, input.month, input.inputCutoff, policy)
  const results = valueMonth({ month: input.month, inputCutoff: input.inputCutoff, data: inputs, policy })
  const revision = (previous?.revision ?? 0) + 1
  const hash = hashOf({ month: input.month, inputCutoff: input.inputCutoff, policy, inputs, results })
  const record: CloseRevision = {
    id: `${input.month}/r${revision}/${hash.slice(0, 12)}`, month: input.month, revision,
    inputCutoff: input.inputCutoff, policy: clone(policy), inputs, results: clone(results), contentHash: hash,
    ...(previous ? { supersedes: previous.id } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    ...(options.createdAt ? { createdAt: options.createdAt } : {}),
  }
  return deepFreeze(record)
}

/** Recompute a revision from its pinned inputs and policy. `identical` is true when the numbers and hash match. */
export function replay(revision: CloseRevision): { results: MonthValuation; contentHash: string; identical: boolean } {
  const results = valueMonth({ month: revision.month, inputCutoff: revision.inputCutoff, data: clone(revision.inputs), policy: clone(revision.policy) })
  const hash = hashOf({ ...revision, results })
  return { results, contentHash: hash, identical: hash === revision.contentHash }
}

/** True when the stored content still matches its hash (detects tampering or a broken store). */
export function verifyRevision(revision: CloseRevision): boolean {
  return hashOf(revision) === revision.contentHash
}

/** The current (latest) revision per month, checking that each chain is consistent. */
export function currentRevisions(revisions: readonly CloseRevision[]): Map<Month, CloseRevision> {
  const byMonth = new Map<Month, CloseRevision[]>()
  for (const revision of revisions) byMonth.set(revision.month, [...(byMonth.get(revision.month) ?? []), revision])
  const current = new Map<Month, CloseRevision>()
  for (const month of [...byMonth.keys()].sort(compareText)) {
    const chain = byMonth.get(month)!.sort((a, b) => a.revision - b.revision)
    chain.forEach((revision, index) => {
      if (revision.revision !== index + 1) throw new RangeError(`Revision numbers for ${month} are not contiguous`)
      if (index > 0 && revision.supersedes !== chain[index - 1]!.id) throw new RangeError(`Revision ${revision.id} does not supersede its predecessor`)
    })
    current.set(month, chain.at(-1)!)
  }
  return current
}

export interface CorrectionInput {
  revisions: readonly CloseRevision[]
  data: ValuationData
  inputCutoff: Instant
  reason: string
  createdAt?: Instant
  /** A new policy for the re-close; defaults to each month's pinned policy. */
  policy?: ReportingPolicy
}

/**
 * Re-close every closed month against corrected data and return superseding revisions for each month whose
 * results changed, as one batch to publish atomically (plan §5.3). Old revisions are never modified.
 */
export function publishCorrection(input: CorrectionInput): { published: CloseRevision[]; unchanged: Month[] } {
  if (!input.reason.trim()) throw new RangeError('A correction needs a reason')
  const published: CloseRevision[] = []
  const unchanged: Month[] = []
  for (const [month, current] of currentRevisions(input.revisions)) {
    const candidate = closeMonth(
      { month, inputCutoff: input.inputCutoff, data: input.data, policy: input.policy ?? current.policy },
      { supersedes: current, reason: input.reason, ...(input.createdAt ? { createdAt: input.createdAt } : {}) },
    )
    // The input cutoff always moves; only a change in numbers, flags, provenance or policy supersedes.
    const same = (revision: CloseRevision) => contentHash({ results: { ...revision.results, inputCutoff: undefined }, policy: revision.policy })
    if (same(candidate) === same(current)) {
      unchanged.push(month)
    } else {
      published.push(candidate)
    }
  }
  return { published, unchanged }
}
