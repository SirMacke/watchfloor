/**
 * The read model: every row the pages need, mapped to `@watchfloor/domain` inputs, plus memoised
 * month valuations. One model is built per data version (see `useModel`) and shared by requests.
 *
 * Sources of the numbers:
 * - Closed months: the latest close revision's published results (immutable, plan §5.3).
 * - Open months and per-account detail: `valueMonth` over the live data, with the same mapping
 *   (`loadValuationData`: observations, the asset register, company statements) and policy
 *   (`valuationPolicy`) that the close routes use, so a close of a month publishes what the page shows.
 */
import type { Client, Snapshot } from '@watchfloor/db'
import { dataFingerprint, isoInstant, loadSnapshot, loadValuationData } from '@watchfloor/db'
import {
  Num, addMonths, classifyImported, monthRange, normalizePolicy, valueMonth, withOwnRules,
  type AccountValuation, type ClosePolicy, type FlowType, type MonthValuation, type Movement, type ReportingPolicy,
  type SpendingCategory, type ValuationData,
} from '@watchfloor/domain'
import type { Amount, AssetClass, MonthState } from '../../shared/types/dashboard'
import { valuationPolicy } from '../write/close'
import { closePolicy } from '../write/context'
import { now as clock } from './clock'
import { dataVersion, useDatabase } from './db'
import { ownSpendingRules } from './rules'

export type Row<K extends keyof Snapshot> = Snapshot[K][number]
export type ClassKey = AssetClass | 'loan'
export const CLASS_ORDER: AssetClass[] = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto']
const CLASS_OF_ROW: Record<string, ClassKey> = {
  cash: 'cash', broker: 'broker', company: 'company', p2p: 'p2p', physical: 'physical', crypto: 'crypto', liability: 'loan',
}
/** UI class key → engine class key. */
export const ENGINE_CLASS = { cash: 'cash', broker: 'brokerage', company: 'companies', p2p: 'p2p', physical: 'physical', crypto: 'crypto' } as const

const FLOW: Record<string, FlowType> = {
  income: 'income', spending: 'spending', transfer: 'transfer', investment_reallocation: 'investmentReallocation',
  debt_principal: 'debtPrincipal', interest: 'interest', fee: 'fee', tax: 'tax', dividend: 'dividend', refund: 'refund',
}

/* ── Decimal helpers: compute in full precision, round only at the API boundary ── */
export const num = (value: string | number | null | undefined) => new Num(value ?? 0)
/** Whole kronor, half away from zero. */
export const whole = (value: string | number | InstanceType<typeof Num>) => new Num(value).toDecimalPlaces(0, Num.ROUND_HALF_UP).toNumber()
export const amount = (value: string | number | InstanceType<typeof Num>, places = 0): Amount =>
  new Num(value).toDecimalPlaces(places, Num.ROUND_HALF_UP).toFixed() as Amount
export const monthKeyOf = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`
export const splitMonth = (key: string) => ({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) })

/** Published results of the latest close revision of a month, in the summary shape both writers store. */
export interface CloseSummary {
  month: string
  revisionNo: number
  revisionId: string
  createdAt: string
  reason: string
  classes: Record<AssetClass, number>
  liabilities: number
  state: Exclude<MonthState, 'open' | 'plan'>
  gaps: { key?: string; accountId?: string; why?: string }[]
}

export interface AccountInfo {
  row: Row<'account'>
  cls: ClassKey
  institution: Row<'institution'>
  connection?: Row<'connection'>
  /** Name without the institution prefix ("Demo Bank · Savings" → "Savings"). */
  short: string
}

export interface Model {
  rows: Snapshot
  data: ValuationData
  policy: ClosePolicy
  reportingPolicy: ReportingPolicy
  builtAt: Date
  /** Months with tracked history, oldest first; the last one is the current (open) month. */
  months: string[]
  currentMonth: string
  closes: Map<string, CloseSummary>
  accounts: AccountInfo[]
  /** Every movement in engine form (splits, tags, categories), for cash flow and tags. */
  movements: Movement[]
  /** Movement rows as classified at read time; `ownRuleId` is the instance's own rule that decided (D-0033). */
  movementRows: Map<string, Row<'movement'> & { tagIds: string[], ownRuleId?: string }>
  valuation(month: string): MonthValuation
  accountValuation(month: string, accountId: string): AccountValuation | undefined
}

function summarise(row: Row<'closeRevision'>): CloseSummary | undefined {
  const results = row.results as Record<string, unknown> | null
  const classes = results?.classes as Record<string, number> | undefined
  if (!classes) return undefined
  const state = String(results!.state ?? 'closed')
  return {
    month: row.month.slice(0, 7), revisionNo: row.revisionNo, revisionId: row.id, createdAt: isoInstant(row.createdAt), reason: row.reason,
    classes: Object.fromEntries(CLASS_ORDER.map(key => [key, Number(classes[key] ?? 0)])) as Record<AssetClass, number>,
    liabilities: Number(results!.liabilities ?? 0),
    state: (['backfill', 'closed', 'unknown', 'incomplete'].includes(state) ? state : 'closed') as CloseSummary['state'],
    gaps: Array.isArray(results!.gaps) ? results!.gaps as CloseSummary['gaps'] : [],
  }
}

function localMonth(date: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit' }).format(date).slice(0, 7)
}

export async function buildModel(client: Client, builtAt = clock()): Promise<Model> {
  const [rows, data] = await Promise.all([loadSnapshot(client.db), loadValuationData(client.db)])
  const reportingPolicy = valuationPolicy(data)
  const policy = normalizePolicy(reportingPolicy)
  const currentMonth = localMonth(builtAt, policy.timezone)

  const latest = new Map<string, Row<'closeRevision'>>()
  for (const revision of rows.closeRevision) {
    const month = revision.month.slice(0, 7)
    if (month > currentMonth) continue
    const previous = latest.get(month)
    if (!previous || revision.revisionNo > previous.revisionNo) latest.set(month, revision)
  }
  const closes = new Map<string, CloseSummary>()
  for (const [month, revision] of latest) {
    const summary = summarise(revision)
    if (summary) closes.set(month, summary)
  }
  // History starts at the first close or the first evidence, whichever is earlier: months with values that are
  // not closed yet (none, or only some, are closed) are shown from the live valuation.
  const first = [[...closes.keys()].sort()[0], rows.observation.map(o => o.effectiveDate.slice(0, 7)).sort()[0]]
    .filter((month): month is string => Boolean(month)).sort()[0] ?? currentMonth
  const months = monthRange(first < currentMonth ? first : currentMonth, currentMonth)

  const institutions = new Map(rows.institution.map(i => [i.id, i]))
  const connections = new Map(rows.connection.map(c => [c.id, c]))
  const order = (cls: ClassKey) => cls === 'loan' ? CLASS_ORDER.length : CLASS_ORDER.indexOf(cls)
  const accounts = rows.account.map((row): AccountInfo => {
    const institution = institutions.get(row.institutionId)!
    const prefix = institution.name + ' · '
    return {
      row, cls: CLASS_OF_ROW[row.reportingClass] ?? 'cash', institution,
      connection: row.connectionId ? connections.get(row.connectionId) : undefined,
      short: row.name.startsWith(prefix) ? row.name.slice(prefix.length) : row.name,
    }
  }).sort((a, b) => order(a.cls) - order(b.cls) || a.row.openedOn.localeCompare(b.row.openedOn) || a.row.id.localeCompare(b.row.id))

  const splits = new Map<string, Row<'movementSplit'>[]>()
  for (const split of rows.movementSplit) splits.set(split.movementId, [...(splits.get(split.movementId) ?? []), split])
  const tagsOf = new Map<string, string[]>()
  for (const link of rows.movementTag) tagsOf.set(link.movementId, [...(tagsOf.get(link.movementId) ?? []), link.tagId])
  // Imported rows take the instance's own rules (D-0033), then the built-in spending rules (category, or tax / own
  // transfer / income) at read time, so rows stored before a rule existed are classified too. Rows set by hand, by a
  // rule when they were stored or by a transfer link are left alone.
  const rules = withOwnRules(ownSpendingRules(rows.rule))
  const own = new Set(rows.rule.map(r => r.id))
  const classified = (m: Row<'movement'>): Row<'movement'> & { ownRuleId?: string } => {
    if (m.classification !== 'import' || m.transferGroup) return m
    const c = classifyImported(m, rules)
    return { ...m, flowType: c.flowType as Row<'movement'>['flowType'], category: c.category as Row<'movement'>['category'],
      ...(c.ruleId && own.has(c.ruleId) ? { ownRuleId: c.ruleId } : {}) }
  }
  const movementRows = new Map(rows.movement.map(m => [m.id, { ...classified(m), tagIds: (tagsOf.get(m.id) ?? []).sort() }]))
  const movements = [...movementRows.values()].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id))
    .map((m): Movement => ({
      id: m.id, accountId: m.accountId, effectiveDate: m.effectiveDate, amount: m.amount, currency: m.unit,
      flowType: FLOW[m.flowType] ?? 'spending',
      ...(m.category ? { category: m.category as SpendingCategory } : {}),
      ...(m.tagIds.length ? { tags: m.tagIds } : {}),
      ...(m.transferGroup ? { transferGroup: m.transferGroup } : {}),
      ...(splits.get(m.id)?.length ? { splits: splits.get(m.id)!.map(s => ({
        amount: s.amount, flowType: FLOW[s.flowType] ?? 'spending', ...(s.category ? { category: s.category as SpendingCategory } : {}),
      })) } : {}),
      classificationSource: m.classification === 'rule' ? 'rule' : m.classification === 'transfer_link' ? 'confirmedTransfer' : 'manual',
      fingerprint: m.sourceFingerprint,
    }))

  const inputCutoff = builtAt.toISOString()
  const valuations = new Map<string, MonthValuation>()
  const valuation = (month: string) => {
    let result = valuations.get(month)
    if (!result) {
      result = valueMonth({ month, inputCutoff, data: monthInputs(data, month, builtAt.getTime()), policy: reportingPolicy })
      valuations.set(month, result)
    }
    return result
  }
  // Per month: account id -> valuation, so a lookup is not a scan of every account.
  const byAccount = new Map<string, Map<string, AccountValuation>>()
  const accountValuation = (month: string, accountId: string) => {
    let lookup = byAccount.get(month)
    if (!lookup) byAccount.set(month, lookup = new Map(valuation(month).accounts.map(a => [a.accountId, a])))
    return lookup.get(accountId)
  }
  return {
    rows, data, policy, reportingPolicy, builtAt, months, currentMonth, closes, accounts, movements, movementRows, valuation, accountValuation,
  }
}

/**
 * The inputs that can still win selection at the month's cutoff. The engine resolves every date
 * through the timezone on each comparison, so handing it every row for every month is slow; rows
 * dropped here could never be selected (plan §5.2 selection is "latest effective date first"):
 * - observations: per account and component, those with the latest eligible effective date (ties
 *   kept), plus every member of the account's latest-dated complete snapshot sets, so set
 *   retirement works as before;
 * - prices per instrument and FX per pair and provider: the latest eligible effective date;
 * - transfer legs: only groups with legs on both sides of the cutoff (funds in transit).
 * Effective dates are calendar days in the reporting timezone, so a string compare against the
 * month's last day is the engine's own eligibility rule.
 *
 * The rows recorded by the cutoff, prices and FX grouped and sorted per key, and the transfer legs
 * are indexed once per data set and cutoff (`inputIndex`), so each month is a binary search per
 * key instead of a scan of every row (a real-scale instance has ~20k FX rates and ~170 months).
 */
export function monthInputs(data: ValuationData, month: string, inputCutoffMs: number): ValuationData {
  const last = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`
  const index = inputIndex(data, inputCutoffMs)
  const latestBy = <T extends { effectiveDate: string }>(rows: readonly T[], key: (row: T) => string) => {
    const best = new Map<string, string>()
    for (const row of rows) if ((best.get(key(row)) ?? '') < row.effectiveDate) best.set(key(row), row.effectiveDate)
    return rows.filter(row => best.get(key(row)) === row.effectiveDate)
  }
  const observations = index.observations.filter(o => o.effectiveDate.slice(0, 10) <= last)
  const component = (o: (typeof observations)[number]) => o.accountId + '|' + (o.scope === 'pocket' ? 'p:' + o.pocketId : o.scope === 'position' ? 'i:' + o.instrumentId : 'a')
  const setDate = new Map<string, string>()
  const setAccount = new Map<string, string>()
  for (const o of observations) {
    if (!o.complete || !o.snapshotSetId) continue
    if ((setDate.get(o.snapshotSetId) ?? '') < o.effectiveDate) setDate.set(o.snapshotSetId, o.effectiveDate)
    setAccount.set(o.snapshotSetId, o.accountId)
  }
  const newestSet = new Map<string, string>()
  for (const [set, date] of setDate) {
    const account = setAccount.get(set)!
    if ((newestSet.get(account) ?? '') < date) newestSet.set(account, date)
  }
  const keep = new Set(latestBy(observations, component))
  for (const o of observations) {
    if (o.complete && o.snapshotSetId && setDate.get(o.snapshotSetId) === newestSet.get(o.accountId)) keep.add(o)
  }
  return {
    ...data,
    observations: observations.filter(o => keep.has(o)),
    prices: index.prices.at(last),
    fxRates: index.fxRates.at(last),
    movements: index.grouped.filter(m => {
      const span = index.legs.get(m.transferGroup!)!
      return span.first <= last && span.last > last
    }),
  }
}

type Inputs<K extends 'observations' | 'prices' | 'fxRates' | 'movements'> = NonNullable<ValuationData[K]>
interface InputIndex {
  observations: Inputs<'observations'>
  prices: { at: (last: string) => Inputs<'prices'> }
  fxRates: { at: (last: string) => Inputs<'fxRates'> }
  grouped: Inputs<'movements'>
  /** Earliest and latest leg date per transfer group. */
  legs: Map<string, { first: string; last: string }>
}
const indexes = new WeakMap<ValuationData, Map<number, InputIndex>>()

/**
 * Rows with the latest effective date on or before a day, per key (ties kept), in input order: the
 * rows of each key sorted by effective date once, then a binary search per call.
 */
function latestIndex<T extends { effectiveDate: string }>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, { row: T; order: number }[]>()
  rows.forEach((row, order) => {
    const list = groups.get(key(row))
    if (list) list.push({ row, order })
    else groups.set(key(row), [{ row, order }])
  })
  const sorted = [...groups.values()].map(list => list.sort((a, b) => a.row.effectiveDate < b.row.effectiveDate ? -1 : a.row.effectiveDate > b.row.effectiveDate ? 1 : a.order - b.order))
  const memo = new Map<string, T[]>()
  return {
    at(last: string): T[] {
      const hit = memo.get(last)
      if (hit) return hit
      const kept: { row: T; order: number }[] = []
      for (const list of sorted) {
        // Last position whose day is on or before `last` (days sort like the full strings).
        let lo = 0, hi = list.length
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (list[mid]!.row.effectiveDate.slice(0, 10) <= last) lo = mid + 1
          else hi = mid
        }
        if (lo === 0) continue
        const best = list[lo - 1]!.row.effectiveDate
        for (let i = lo - 1; i >= 0 && list[i]!.row.effectiveDate === best; i--) kept.push(list[i]!)
      }
      const result = kept.sort((a, b) => a.order - b.order).map(entry => entry.row)
      memo.set(last, result)
      return result
    },
  }
}

function inputIndex(data: ValuationData, inputCutoffMs: number): InputIndex {
  let byCutoff = indexes.get(data)
  if (!byCutoff) indexes.set(data, byCutoff = new Map())
  const cached = byCutoff.get(inputCutoffMs)
  if (cached) return cached
  const recorded = <T extends { recordedAt?: string }>(rows: readonly T[] | undefined) =>
    (rows ?? []).filter(row => !row.recordedAt || Date.parse(row.recordedAt) <= inputCutoffMs)
  const grouped = (data.movements ?? []).filter(m => m.transferGroup)
  const legs = new Map<string, { first: string; last: string }>()
  for (const m of grouped) {
    const day = m.effectiveDate.slice(0, 10)
    const span = legs.get(m.transferGroup!)
    if (!span) legs.set(m.transferGroup!, { first: day, last: day })
    else {
      if (day < span.first) span.first = day
      if (day > span.last) span.last = day
    }
  }
  const index: InputIndex = {
    observations: recorded(data.observations),
    prices: latestIndex(recorded(data.prices), p => p.instrumentId + '|' + p.unit),
    fxRates: latestIndex(recorded(data.fxRates), r => [r.fromCurrency, r.toCurrency].sort().join('/') + '|' + r.provider),
    grouped, legs,
  }
  byCutoff.set(inputCutoffMs, index)
  return index
}

/* ── One model per data version ─────────────────────────────────────────── */
const KEY = Symbol.for('watchfloor.readModel')
type Cache = { key: string; model: Promise<Model> }
const store = globalThis as Record<symbol, Cache | undefined>

/**
 * The current read model. Rebuilt when the database fingerprint changes (rows added or removed),
 * after any write request handled by this process (`invalidateReadModels`), or when the month turns.
 */
export async function useModel(): Promise<Model> {
  const client = await useDatabase()
  const at = clock()
  const key = [dataVersion(), await dataFingerprint(client.db), localMonth(at, closePolicy().timezone ?? 'Europe/Stockholm')].join('|')
  const cached = store[KEY]
  if (cached?.key === key) return cached.model
  const model = buildModel(client, at)
  store[KEY] = { key, model }
  model.catch(() => { if (store[KEY]?.model === model) store[KEY] = undefined })
  return model
}

/**
 * Builds the read model for the current data in the background and values every month, so the next
 * page does not wait for it (after a write; `plugins/db.ts`). Failures are left to the next request.
 */
export function warmReadModel() {
  setTimeout(() => {
    useModel().then((model) => { for (const month of model.months) model.valuation(month) }).catch(() => {})
  }, 0)
}

/* ── Shared lookups ─────────────────────────────────────────────────────── */

/** Net-worth contribution of an account in whole kronor (liabilities negative); null when no value. */
export function accountWorth(model: Model, month: string, accountId: string): number | null {
  const valued = model.accountValuation(month, accountId)
  if (!valued || valued.value === null) return null
  if (valued.state !== 'value' && valued.state !== 'zero') return null
  if (valued.flags.incomplete && !valued.components.some(c => c.included)) return null
  return whole(valued.netWorthValue)
}

/**
 * The part of an account's value that is accrued and not yet paid out, in whole kronor (D-0030): interest a
 * savings account has added up and credits once a year. It is inside `accountWorth`; it cannot be withdrawn.
 * Zero when there is none, when the account has no value that month, and for a loan.
 */
export function accountAccrued(model: Model, month: string, accountId: string): number {
  if (accountWorth(model, month, accountId) === null) return 0
  const valued = model.accountValuation(month, accountId)
  return valued?.accrued && valued.type !== 'liability' ? whole(valued.accrued) : 0
}

/** The accrued, not yet paid part of what the given classes hold in a month (all asset classes by default). */
export function classAccrued(model: Model, month: string, classes: readonly AssetClass[] = CLASS_ORDER): number {
  return model.accounts.filter(a => a.cls !== 'loan' && classes.includes(a.cls))
    .reduce((sum, a) => sum + accountAccrued(model, month, a.row.id), 0)
}

export interface MonthTotals {
  assets: Record<AssetClass, number>
  debt: number
  state: MonthState
  revised: boolean
  gap?: { asset: AssetClass; source: string; reason: string }
}

/** Month totals as the pages show them: published close results, else the live valuation. */
export function monthTotals(model: Model, month: string): MonthTotals {
  const close = model.closes.get(month)
  if (close) {
    const raw = close.gaps.find(g => g.key && (CLASS_ORDER as string[]).includes(g.key))
    let gap: MonthTotals['gap']
    if (raw) {
      const asset = raw.key as AssetClass
      const account = gapAccount(model, month, raw)
      gap = { asset, source: account ? account.row.name : asset, reason: raw.why ?? close.state }
    }
    return {
      assets: Object.fromEntries(CLASS_ORDER.map(key => [key, whole(close.classes[key])])) as Record<AssetClass, number>,
      debt: whole(close.liabilities), state: close.state, revised: close.revisionNo > 1, gap,
    }
  }
  const valued = model.valuation(month)
  const assets = Object.fromEntries(CLASS_ORDER.map(key => [key, 0])) as Record<AssetClass, number>
  let debt = 0
  let gap: MonthTotals['gap']
  for (const info of model.accounts) {
    const worth = accountWorth(model, month, info.row.id) ?? 0
    if (info.cls === 'loan') debt -= worth
    else assets[info.cls] += worth
    const row = valued.accounts.find(a => a.accountId === info.row.id)
    if (!gap && info.cls !== 'loan' && row && (row.state === 'unknown' || row.flags.incomplete)) {
      gap = { asset: info.cls, source: info.row.name, reason: row.issues[0]?.message ?? 'no evidence for this month' }
    }
  }
  assets.cash += whole(valued.totals.inTransit)
  return { assets, debt, state: 'open', revised: false, gap }
}

/**
 * The account a published gap refers to: named by id, else the class's account without evidence
 * that month, else the one whose live valuation is incomplete or carries an issue (e.g. stale FX).
 */
export function gapAccount(model: Model, month: string, gap: CloseSummary['gaps'][number]): AccountInfo | undefined {
  // An account that was not open that month, or stood at a recorded zero, cannot be what is missing.
  const idle = (a: AccountInfo) => ['preOpening', 'closed', 'zero'].includes(model.accountValuation(month, a.row.id)?.state ?? '')
  const inClass = model.accounts.filter(a => a.cls === gap.key && !idle(a))
  return model.accounts.find(a => a.row.id === gap.accountId)
    ?? inClass.find(a => !hasEvidenceIn(model, a.row.id, month))
    ?? inClass.find(a => model.accountValuation(month, a.row.id)?.flags.incomplete)
    ?? inClass.find(a => (model.accountValuation(month, a.row.id)?.issues.length ?? 0) > 0)
    ?? inClass.find(a => {
      // Month-level FX issues name a currency, not an account.
      const currencies = new Set(model.valuation(month).issues.flatMap(i => i.currency ? [i.currency] : []))
      return model.accountValuation(month, a.row.id)?.native.some(n => currencies.has(n.currency)) ?? false
    })
}

const evidence = new WeakMap<Model, Set<string>>()
/** True when the account has an observation dated inside the month. */
export function hasEvidenceIn(model: Model, accountId: string, month: string) {
  let keys = evidence.get(model)
  if (!keys) evidence.set(model, keys = new Set(model.rows.observation.map(o => o.accountId + '|' + o.effectiveDate.slice(0, 7))))
  return keys.has(accountId + '|' + month)
}

/** True when the account was closed on or before the end of the current month: it holds nothing and needs no fresh data. */
export const isClosed = (model: Model, info: AccountInfo) => Boolean(info.row.closedOn && info.row.closedOn.slice(0, 7) <= model.currentMonth)

/** Months closed by a revision, oldest first (the open month excluded). */
export const closedMonths = (model: Model) => model.months.filter(month => model.closes.has(month))

export const previousMonth = (month: string) => addMonths(month, -1)
