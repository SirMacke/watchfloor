/**
 * Account and asset-class pages (`AccountDetail`, one layout per kind).
 *
 * - `/accounts/<slug>`: one account, in the layout of its class. `accountDetail` also takes what older links
 *   carry (the account id, a slug from before a rename, a class id, `broker`, `company`, `bank`) and answers
 *   with the page those now live on; `path` is that page's address, so the caller can redirect (D-0025).
 * - `/assets/<class>` (`cash`, `brokerage`, `companies`, `p2p`, `physical`, `crypto`, `liabilities`): the class
 *   page, the sum of its accounts with each account's history and a link to it (`classPage`).
 */
import { isoInstant } from '@watchfloor/db'
import {
  Num, addMonths, buildWaterfall, monthEndCutoff, resolveFx, valueAsset,
  type Asset, type AssetEvent, type FxRate, type OwnershipInterest,
} from '@watchfloor/domain'
import type {
  AccountDetail, AssetClass, BankDetail, BridgeStep, BrokerDetail, ClassAccount, ClassDetail, ClassHistory, CompanyDetail, CryptoDetail, DetailStatus,
  MoneyFlow, P2PDetail, Period, PhysicalDetail, SeriesKey, StatementRow,
} from '../../shared/types/dashboard'
import { MON, MONTH } from '../../shared/utils/format'
import { isoWithOffset, now } from './clock'
import { accountHref, classHref, companyEntityOf, primaryAccount, wealthMonth } from './dashboard'
import {
  accountAccrued, accountWorth, amount, isClosed, monthInputs, monthTotals, num, splitMonth, whole, type AccountInfo, type ClassKey, type Model,
  type Row,
} from './model'
import { sourceInfos } from './sources'

type Dec = InstanceType<typeof Num>
const GROUP: Record<ClassKey, { label: string; anchor: string }> = {
  cash: { label: 'Cash & savings', anchor: 'cash' }, broker: { label: 'Brokerage', anchor: 'brokerage' },
  company: { label: 'Companies', anchor: 'companies' }, p2p: { label: 'P2P', anchor: 'p2p' },
  physical: { label: 'Physical', anchor: 'physical' }, crypto: { label: 'Crypto', anchor: 'crypto' },
  loan: { label: 'Liabilities', anchor: 'liabilities' },
}
const CLASS_IDS: Record<string, ClassKey> = {
  cash: 'cash', brokerage: 'broker', companies: 'company', p2p: 'p2p', physical: 'physical', crypto: 'crypto', liabilities: 'loan',
}
/** How many of an account's latest movements its page lists. */
const MOVEMENT_LIMIT = 25
const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0)
const dayMon = (date: string) => `${date.slice(8, 10)} ${MON[Number(date.slice(5, 7)) - 1]}`
const dayYear = (date: string) => `${dayMon(date)} ${date.slice(2, 4)}`
const shortYear = (month: string) => `${MON[Number(month.slice(5, 7)) - 1]} ’${month.slice(2, 4)}`

/** The class page behind `/assets/<id>`; null for anything but a class id, or a class without accounts. */
export function classPage(model: Model, id: string): ClassDetail | null {
  return Object.hasOwn(CLASS_IDS, id) ? classDetail(model, CLASS_IDS[id]!) : null
}

/** A class's month-ends by account, for the Overview; null for anything but an asset class with accounts. */
export function classHistoryPage(model: Model, id: string): ClassHistory | null {
  const cls = Object.hasOwn(CLASS_IDS, id) ? CLASS_IDS[id]! : null
  return cls && cls !== 'loan' ? classHistory(model, cls) : null
}

/** The account a link or API call names: by slug, by id, or by a slug it had before a rename. */
export function findAccountInfo(model: Model, ref: string): AccountInfo | undefined {
  const alias = () => model.rows.accountSlugAlias.find(row => row.slug === ref)?.accountId
  return model.accounts.find(a => a.row.slug === ref) ?? model.accounts.find(a => a.row.id === ref)
    ?? model.accounts.find(a => a.row.id === alias())
}

/**
 * The page for whatever `/accounts/<ref>` was asked with. An account is found by slug, id or retired slug. The
 * words the class pages used to live under (`/accounts/brokerage`, and the short `bank`, `broker`, `company`)
 * still answer; `path` on the result says where the page is now.
 */
export function accountDetail(model: Model, ref: string): AccountDetail | null {
  const info = findAccountInfo(model, ref) ?? (ref === 'broker' || ref === 'company' ? primaryAccount(model, ref) : undefined)
  if (!info) return classPage(model, ref === 'bank' ? 'cash' : ref)
  switch (info.cls) {
    case 'cash': case 'loan': return bank(model, [info])
    case 'broker': return broker(model, info)
    case 'company': return company(model, info)
    case 'p2p': return p2p(model, [info])
    case 'physical': return physical(model, [info])
    case 'crypto': return crypto(model, [info])
  }
}

/* ── Shared ───────────────────────────────────────────────────────────── */
function period(model: Model, month: string): Period {
  const totals = monthTotals(model, month)
  return { ...splitMonth(month), state: totals.state, ...(totals.revised ? { revised: true } : {}) }
}

function status(model: Model, infos: AccountInfo[]): DetailStatus {
  const at = now()
  // A closed account is finished: there is no source to keep fresh.
  const closed = infos.length === 1 && isClosed(model, infos[0]!) ? infos[0]!.row.closedOn! : null
  if (closed) return { tone: null, label: `Closed · ${MON[Number(closed.slice(5, 7)) - 1]} ${closed.slice(0, 4)}` }
  const source = sourceInfos(model, at).find(s => s.accounts.includes(infos[0]!))
  if (!source) return { tone: null, label: 'Unknown' }
  const snapshot = source.latestRecorded ? isoWithOffset(new Date(source.latestRecorded), model.policy.timezone) : undefined
  const tone: DetailStatus['tone'] = source.state === 'manual' ? null : source.state
  const label = source.state === 'ok' ? `${source.name} · ${source.method}`
    : source.state === 'stale' ? `Stale · ${source.method.toLowerCase()}` : source.state === 'manual' ? 'Manual' : source.label
  const connection = infos.map(i => i.connection).find(c => c?.consentExpiry)
  const expires = connection?.consentExpiry ? isoInstant(connection.consentExpiry) : undefined
  const daysLeft = expires ? Math.floor((Date.parse(expires) - at.getTime()) / 86_400_000) : -1
  return {
    tone, label, ...(snapshot ? { snapshot } : {}),
    ...(expires && daysLeft >= 0 ? { consent: { label: source.method, expires: expires.slice(0, 10), daysLeft } } : {}),
  }
}

const worth = (model: Model, month: string, infos: AccountInfo[]) =>
  sum(infos.map(info => accountWorth(model, month, info.row.id) ?? 0))

/** Shared head of a detail. One account: its own name, id and address; several (a class split): the class's. */
const base = (model: Model, infos: AccountInfo[]) => ({
  id: infos.length === 1 ? infos[0]!.row.id : GROUP[infos[0]!.cls].anchor,
  path: infos.length === 1 ? accountHref(infos[0]!) : classHref(infos[0]!.cls),
  title: infos.length === 1 ? infos[0]!.row.name : GROUP[infos[0]!.cls].label, group: GROUP[infos[0]!.cls], status: status(model, infos),
  value: amount(worth(model, model.currentMonth, infos)),
  ...(infos.length === 1 ? { accountId: infos[0]!.row.id, slug: infos[0]!.row.slug } : {}),
})

/** The other leg of an own-account transfer, else the counterparty or description. */
function counterpart(model: Model, movement: Row<'movement'>) {
  if (movement.transferGroup) {
    const other = movementIndex(model).byGroup.get(movement.transferGroup)?.find(m => m.id !== movement.id)
    const account = other && model.accounts.find(a => a.row.id === other.accountId)
    if (account) return account.row.name
  }
  return movement.counterparty ?? movement.description
}
type MovementRow = Model['movementRows'] extends Map<string, infer R> ? R : never
/**
 * Movement rows by account and by transfer group, in the model's row order, built once per model. A household
 * has tens of thousands of movements; scanning all of them for every month of a page is what made pages slow.
 */
const movementIndexes = new WeakMap<Model, { byAccount: Map<string, MovementRow[]>; byGroup: Map<string, MovementRow[]> }>()
function movementIndex(model: Model) {
  let index = movementIndexes.get(model)
  if (!index) {
    index = { byAccount: new Map(), byGroup: new Map() }
    for (const row of model.movementRows.values()) {
      const own = index.byAccount.get(row.accountId)
      if (own) own.push(row)
      else index.byAccount.set(row.accountId, [row])
      if (!row.transferGroup) continue
      const legs = index.byGroup.get(row.transferGroup)
      if (legs) legs.push(row)
      else index.byGroup.set(row.transferGroup, [row])
    }
    movementIndexes.set(model, index)
  }
  return index
}
/** The movements of these accounts, in the model's row order. */
function rowsOf(model: Model, infos: AccountInfo[]): MovementRow[] {
  if (infos.length === 1) return movementIndex(model).byAccount.get(infos[0]!.row.id) ?? []
  const ids = new Set(infos.map(i => i.row.id))
  return [...model.movementRows.values()].filter(m => ids.has(m.accountId))
}
const movementsIn = (model: Model, infos: AccountInfo[], month: string, rows = rowsOf(model, infos)) =>
  rows.filter(m => m.effectiveDate.startsWith(month))
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.id.localeCompare(b.id))
/** The latest movements of these accounts, newest first, and a label saying how many there are in all. */
function latestMovements(model: Model, infos: AccountInfo[], limit = MOVEMENT_LIMIT) {
  const all = rowsOf(model, infos).filter(m => m.effectiveDate.slice(0, 7) <= model.currentMonth)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.id.localeCompare(b.id))
  return { rows: all.slice(0, limit), label: all.length > limit ? `Latest ${limit} of ${all.length}` : all.length === 1 ? '1 in all' : `${all.length} in all` }
}
/** A movement's amount in the base currency, at the rate of its own day (the first rate on record, before any). */
function baseAmount(model: Model, movement: { amount: string; unit: string; effectiveDate: string }): number {
  const value = Number(movement.amount)
  if (!value || movement.unit === model.policy.baseCurrency) return value
  const rates = market(model).fx.get(movement.unit)
  return value * (latestAt(rates, movement.effectiveDate.slice(0, 10))?.rate ?? rates?.[0]?.rate ?? 0)
}
/** Money in and out of an investment account: deposits, withdrawals and payouts. Trades, corporate actions and fees move nothing in or out. */
const MONEY_FLOWS = new Set(['transfer', 'dividend', 'interest'])
/** What a movement is called in a list of an account's money in and out. */
const flowName = (movement: MovementRow) => movement.flowType === 'transfer' ? (Number(movement.amount) >= 0 ? 'Deposit' : 'Withdrawal')
  : capital(movement.flowType)
/**
 * The latest money in and out of these accounts, newest first, in the base currency: deposits, withdrawals,
 * dividends and interest. The payouts of one day are one row (a copy portfolio is paid dozens of cent-sized
 * dividends a day). A movement with a zero amount moved nothing: it is counted in `omitted`, never listed.
 */
function moneyFlows(model: Model, infos: AccountInfo[], limit: number) {
  const all = rowsOf(model, infos).filter(m => MONEY_FLOWS.has(m.flowType) && m.effectiveDate.slice(0, 7) <= model.currentMonth)
  const moved = all.filter(m => Number(m.amount) !== 0)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.id.localeCompare(b.id))
  const rows: { date: string; type: string; detail: string; value: number; count: number }[] = []
  for (const m of moved) {
    const type = flowName(m), last = rows.at(-1)
    if (m.flowType !== 'transfer' && last?.count && last.date === m.effectiveDate && last.type === type) {
      last.count += 1
      last.detail = `${last.count} payments`
      last.value += baseAmount(model, m)
    } else {
      rows.push({ date: m.effectiveDate, type, detail: counterpart(model, m), value: baseAmount(model, m), count: m.flowType === 'transfer' ? 0 : 1 })
    }
  }
  return {
    rows: rows.slice(0, limit).map((row): MoneyFlow => ({ date: row.date, type: row.type, detail: row.detail, amount: amount(row.value, 2) })),
    omitted: all.length - moved.length,
    label: rows.length > limit ? `Latest ${limit} of ${rows.length}` : rows.length === 1 ? '1 in all' : `${rows.length} in all`,
  }
}
/** What was moved into and out of an account in these months, in the base currency: `count` picks the movements. */
function movedIn(model: Model, rows: MovementRow[], months: string[], count: (movement: MovementRow) => boolean = () => true) {
  let paidIn = 0, takenOut = 0
  for (const m of rows) {
    if (!months.includes(m.effectiveDate.slice(0, 7)) || !count(m)) continue
    const value = baseAmount(model, m)
    if (value > 0) paidIn += value
    else takenOut -= value
  }
  return { paidIn, takenOut }
}
const isTransfer = (movement: MovementRow) => movement.flowType === 'transfer'
/** The months from the first one where `held` is true (only the open month when it never is). */
const since = (model: Model, held: (month: string) => boolean) => {
  const first = model.months.findIndex(held)
  return first < 0 ? model.months.slice(-1) : model.months.slice(first)
}
/** The FX rates that can win at a month's cutoff, once per model and month (`monthInputs` scans every input row). */
const fxCache = new WeakMap<Model, Map<string, FxRate[]>>()
function fxInputs(model: Model, month: string): readonly FxRate[] {
  let months = fxCache.get(model)
  if (!months) fxCache.set(model, months = new Map())
  let rates = months.get(month)
  if (!rates) months.set(month, rates = [...monthInputs(model.data, month, model.builtAt.getTime()).fxRates ?? []])
  return rates
}
/** The engine's as-of point for a month-end cutoff (not exported by the domain index). */
const asOfMonth = (model: Model, month: string) => ({
  effective: Date.parse(monthEndCutoff(month, model.policy.timezone)), recorded: model.builtAt.getTime(), timezone: model.policy.timezone,
})

/* ── Holdings over time ───────────────────────────────────────────────── */
/** Shades of a class colour, alternating light and dark so neighbouring segments of a stack stay apart. */
const shadesOf = (color: string) => [
  color, `color-mix(in srgb, ${color} 52%, #fff)`, `color-mix(in srgb, ${color} 58%, #000)`, `color-mix(in srgb, ${color} 28%, #fff)`,
  `color-mix(in srgb, ${color} 76%, #000)`, `color-mix(in srgb, ${color} 62%, #9a9a9a)`,
]
const OTHER_COLOR = '#5d6470'
/** Money in the account that is in no holding. */
const CASH_COLOR = '#a4a9b3'
/** A value that is known but not what it is made of: the class colour, held back. */
const undividedOf = (color: string) => `color-mix(in srgb, ${color} 44%, #1d1d1d)`
/** The outline of a remainder (`hollow`): the class colour, paler, so it is no holding's colour. */
const remainderOf = (color: string) => `color-mix(in srgb, ${color} 62%, #c9ced6)`
/**
 * What the holdings at their prices, and a cash balance on record, leave of an account's value (D-0037). It is
 * named for what it holds: the price changes since those prices and, where no cash balance says how much cash
 * there is, the cash. It is never called cash alone (D-0029).
 */
const REMAINDER = 'Price change', REMAINDER_WITH_CASH = 'Price change and cash'
/** A month known only by its total: no holdings are on record for it, or one of them has no price. */
const TOTAL_ONLY = 'Total only'
/** Holdings the history names before the rest are summed as "Other". */
const HOLDING_SERIES = 6

/** Latest dated row at or before a day; rows are sorted by date. */
function latestAt<T extends { date: string }>(rows: T[] | undefined, last: string): T | undefined {
  if (rows) for (let index = rows.length - 1; index >= 0; index--) if (rows[index]!.date <= last) return rows[index]
  return undefined
}

interface Market {
  prices: Map<string, { date: string; price: number; currency: string }[]>
  /** Base currency per unit of the keyed currency. */
  fx: Map<string, { date: string; rate: number }[]>
}
const MARKETS = new WeakMap<Model, Market>()
/** Prices per instrument and FX per currency, sorted once per model: a history asks for them month by month. */
function market(model: Model): Market {
  let found = MARKETS.get(model)
  if (!found) {
    const order = (a: { effectiveDate: string; recordedAt: string }, b: { effectiveDate: string; recordedAt: string }) =>
      a.effectiveDate.localeCompare(b.effectiveDate) || a.recordedAt.localeCompare(b.recordedAt)
    const prices: Market['prices'] = new Map(), fx: Market['fx'] = new Map()
    for (const p of [...model.data.prices ?? []].sort(order)) {
      prices.set(p.instrumentId, [...(prices.get(p.instrumentId) ?? []), { date: p.effectiveDate.slice(0, 10), price: Number(p.price), currency: p.currency }])
    }
    const base = model.policy.baseCurrency
    for (const r of [...model.data.fxRates ?? []].sort(order)) {
      const foreign = r.toCurrency === base ? r.fromCurrency : r.fromCurrency === base ? r.toCurrency : null
      if (!foreign || !Number(r.rate)) continue
      fx.set(foreign, [...(fx.get(foreign) ?? []), { date: r.effectiveDate.slice(0, 10), rate: r.toCurrency === base ? Number(r.rate) : 1 / Number(r.rate) }])
    }
    MARKETS.set(model, found = { prices, fx })
  }
  return found
}

/**
 * What an account held at each month-end, per instrument id in the base currency; null for a month without a
 * record of its holdings.
 *
 * An account valued by its parts gives what the valuation counted. An account valued by its total (a broker
 * statement figure) may still have positions on record: the latest set at or before the month-end, at that
 * month-end's prices and rates. Those explain the total, they do not replace it, and a month where one of them
 * has no price is left undivided rather than guessed.
 */
function holdingsOf(model: Model, info: AccountInfo): (month: string) => Map<string, number> | null {
  const recorded = model.rows.observation.filter(o => o.accountId === info.row.id && o.scope === 'position' && o.instrumentId)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || isoInstant(a.recordedAt).localeCompare(isoInstant(b.recordedAt)))
  const dates = [...new Set(recorded.map(o => o.effectiveDate))].map(date => ({ date }))
  const { prices, fx } = market(model)
  const base = model.policy.baseCurrency
  return (month) => {
    const parts = model.accountValuation(month, info.row.id)?.components.filter(c => c.included) ?? []
    if (parts.some(c => c.kind === 'position' || c.kind === 'pocket') && !parts.some(c => c.kind === 'account')) {
      const held = new Map<string, number>()
      for (const c of parts) if (c.kind === 'position') held.set(c.key.slice('position:'.length), (held.get(c.key.slice('position:'.length)) ?? 0) + Number(c.baseValue ?? 0))
      return held
    }
    const last = endOf(month)
    const set = latestAt(dates, last)
    if (!set) return null
    const held = new Map<string, number>()
    // A corrected quantity is recorded later for the same day: the last row of an instrument wins.
    for (const o of recorded) {
      if (o.effectiveDate !== set.date) continue
      const quote = latestAt(prices.get(o.instrumentId!), last)
      const rate = !quote ? undefined : quote.currency === base ? 1 : latestAt(fx.get(quote.currency), last)?.rate
      if (!quote || !rate) {
        if (Number(o.quantity)) return null
        continue
      }
      held.set(o.instrumentId!, Number(o.quantity ?? 0) * quote.price * rate)
    }
    return held
  }
}

/**
 * Cash in a broker account at each month-end, in the base currency; null where no cash balance is on record.
 *
 * An account valued by its parts: its pockets, as the valuation counted them. An account valued by its total:
 * its pocket balances on record at that month-end, as long as they are at least as new as the holdings they
 * stand next to (an older balance says nothing about what later trades left). What an account's total exceeds
 * its holdings by is not cash on that ground alone: holdings carried at an old price leave such a gap too.
 */
function cashOf(model: Model, info: AccountInfo): (month: string) => number | null {
  const own = model.rows.observation.filter(o => o.accountId === info.row.id)
  const pockets = own.filter(o => o.scope === 'pocket' && o.pocketId)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || isoInstant(a.recordedAt).localeCompare(isoInstant(b.recordedAt)))
  const pocketDates = [...new Set(pockets.map(o => o.effectiveDate))].map(date => ({ date }))
  const positionDates = [...new Set(own.filter(o => o.scope === 'position' && o.instrumentId).map(o => o.effectiveDate))].sort().map(date => ({ date }))
  const { fx } = market(model)
  const base = model.policy.baseCurrency
  return (month) => {
    const parts = model.accountValuation(month, info.row.id)?.components.filter(c => c.included) ?? []
    if (parts.some(c => c.kind === 'position' || c.kind === 'pocket') && !parts.some(c => c.kind === 'account')) {
      return sum(parts.filter(c => c.kind === 'pocket').map(c => Number(c.baseValue ?? 0)))
    }
    const last = endOf(month)
    const set = latestAt(pocketDates, last)
    if (!set || set.date < (latestAt(positionDates, last)?.date ?? '')) return null
    // A corrected balance is recorded later for the same day: the last row of a pocket wins.
    const balances = new Map<string, (typeof pockets)[number]>()
    for (const o of pockets) if (o.effectiveDate === set.date) balances.set(o.pocketId!, o)
    let cash = 0
    for (const o of balances.values()) {
      const rate = o.unit === base ? 1 : latestAt(fx.get(o.unit), last)?.rate
      if (!rate) return null
      cash += Number(o.amount ?? 0) * rate
    }
    return cash
  }
}

/**
 * A month-end value history split by holding, for the stacked chart of an account page. The total stays the
 * valued figure: holdings stack up to it, and holdings that add up to more than the total are scaled to fit.
 * What they leave of it is cash as far as a cash balance on record says so (`cash`), and beyond that the
 * remainder: "Price change", or "Price change and cash" when some month with a remainder has no cash balance on
 * record. Series, bottom of the stack first: the largest holdings now (then by their peak), "Other" for the long
 * tail, "Cash", the remainder (`hollow`), and "Total only" for a month without a record of the holdings. An
 * account with no such record at all keeps one series, its total.
 */
function holdingHistory(options: {
  months: string[]
  total(month: string): number
  held(month: string): Map<string, number> | null
  label(key: string): string
  /** One colour per named holding. */
  palette: string[]
  /** The class colour and the label of the single series when nothing is ever split. */
  color: string
  totalLabel: string
  /**
   * The cash on record at a month-end, null when none is. Left out, all that the holdings leave of the total is
   * cash: an account valued by its parts is its holdings and its pockets, nothing else.
   */
  cash?(month: string): number | null
}) {
  const months = options.months.map((month) => {
    const total = Math.max(0, options.total(month))
    const held = options.held(month)
    if (!held) return { total, parts: null, cash: 0, rest: 0, undivided: total, cashKnown: false }
    const parts = new Map([...held].filter(([, value]) => value > 0))
    const invested = sum(parts.values())
    if (invested > total) for (const [key, value] of parts) parts.set(key, value * total / invested)
    const left = Math.max(0, total - invested)
    const known = options.cash ? options.cash(month) : left
    const cash = Math.min(left, Math.max(0, known ?? 0))
    return { total, parts, cash, rest: left - cash, undivided: 0, cashKnown: known !== null }
  })
  const keys = [...new Set(months.flatMap(month => [...month.parts?.keys() ?? []]))]
  if (!keys.length) {
    return {
      series: [{ label: options.totalLabel, color: options.color }] as SeriesKey[], values: months.map(month => [amount(month.total)]),
      split: false, colorOf: () => undefined as string | undefined, cashColor: undefined as string | undefined, restColor: undefined as string | undefined,
    }
  }
  const now = months.at(-1)!.parts
  const peak = new Map(keys.map(key => [key, Math.max(...months.map(month => month.parts?.get(key) ?? 0))]))
  const ranked = keys.sort((a, b) => (now?.get(b) ?? 0) - (now?.get(a) ?? 0) || peak.get(b)! - peak.get(a)! || options.label(a).localeCompare(options.label(b)))
  const limit = Math.min(HOLDING_SERIES, options.palette.length)
  const named = ranked.slice(0, ranked.length > limit ? limit - 1 : limit)
  const rest = ranked.slice(named.length)
  // Under one unit is rounding, not cash and not a gap.
  const cash = months.some(month => month.cash >= 1)
  const remainder = months.filter(month => month.rest >= 1)
  const undivided = months.some(month => month.undivided >= 1)
  const series: SeriesKey[] = [
    ...named.map((key, index) => ({ label: options.label(key), color: options.palette[index]! })),
    ...(rest.length ? [{ label: `Other (${rest.length})`, color: OTHER_COLOR }] : []),
    ...(cash ? [{ label: 'Cash', color: CASH_COLOR }] : []),
    ...(remainder.length ? [{ label: remainder.every(month => month.cashKnown) ? REMAINDER : REMAINDER_WITH_CASH, color: remainderOf(options.color), hollow: true as const }] : []),
    ...(undivided ? [{ label: TOTAL_ONLY, color: undividedOf(options.color) }] : []),
  ]
  const values = months.map((month) => {
    const raw = [
      ...named.map(key => month.parts?.get(key) ?? 0),
      ...(rest.length ? [sum(rest.map(key => month.parts?.get(key) ?? 0))] : []),
      ...(cash ? [month.cash >= 1 ? month.cash : 0] : []),
      ...(remainder.length ? [month.rest >= 1 ? month.rest : 0] : []),
      ...(undivided ? [month.undivided] : []),
    ]
    // Each part is rounded on its own; the largest carries the difference, so the column adds up to the value.
    const rounded = raw.map(Math.round)
    const largest = rounded.indexOf(Math.max(...rounded))
    if (rounded[largest]) rounded[largest]! += Math.round(month.total) - sum(rounded)
    return rounded.map(value => amount(Math.max(0, value)))
  })
  return {
    series, values, split: true, cashColor: cash ? CASH_COLOR : undefined, restColor: remainder.length ? remainderOf(options.color) : undefined,
    colorOf: (key: string) => named.includes(key) ? options.palette[named.indexOf(key)]! : rest.includes(key) ? OTHER_COLOR : undefined,
  }
}

/* ── Broker ───────────────────────────────────────────────────────────── */
/** Swedish ISK schablon tax by year (synthetic parameters for the demo instance). The allowance is in `ISK_TAX_CURRENCY`. */
const ISK_TAX: Record<number, { allowance: number; schablonRate: number; taxRate: number }> = {
  2025: { allowance: 150_000, schablonRate: 0.0296, taxRate: 0.30 },
  2026: { allowance: 300_000, schablonRate: 0.0355, taxRate: 0.30 },
}

const ISK_TAX_CURRENCY = 'SEK'

function broker(model: Model, info: AccountInfo): BrokerDetail {
  const months = model.months
  const current = model.currentMonth
  const value = accountWorth(model, current, info.row.id) ?? 0
  const yearAgo = accountWorth(model, addMonths(current, -12), info.row.id)
  const own = rowsOf(model, [info])
  const deposits = (month: string) => movedIn(model, own, [month], isTransfer).paidIn

  // Positions are informational on a total-mode account: the account total stays the valued figure.
  const at = asOfMonth(model, current)
  const positions = model.rows.observation.filter(o => o.accountId === info.row.id && o.scope === 'position' && o.effectiveDate <= endOf(current))
  const snapshotDate = positions.map(o => o.effectiveDate).sort().at(-1)
  const priceOn = (instrumentId: string, last: string) => (model.data.prices ?? [])
    .filter(p => p.instrumentId === instrumentId && p.effectiveDate <= last)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.recordedAt.localeCompare(b.recordedAt)).at(-1)
  const held = positions.filter(o => o.effectiveDate === snapshotDate && o.quantity).map((o) => {
    const instrument = model.rows.instrument.find(i => i.id === o.instrumentId)!
    const quote = priceOn(o.instrumentId!, endOf(current))
    const yearAgoQuote = priceOn(o.instrumentId!, endOf(addMonths(current, -12)))
    const fx = quote ? resolveFx(fxInputs(model, current), quote.currency, model.policy, at) : undefined
    const marketValue = quote && fx ? num(o.quantity).times(quote.price).times(fx.rate) : new Num(0)
    return {
      key: o.instrumentId!, name: instrument.name, kind: instrument.kind === 'fund' ? 'Fund' : 'Stock', units: amount(o.quantity!, 4),
      price: quote ? amount(quote.price, 2) : null, ...(quote && quote.currency !== model.policy.baseCurrency ? { currency: quote.currency } : {}),
      ...(quote ? { priced: quote.effectiveDate.slice(0, 10) } : {}), lastTrade: Boolean(quote?.provider.startsWith('trade:')),
      value: amount(marketValue), share: value ? marketValue.toNumber() / value : 0,
      change: quote && yearAgoQuote ? num(quote.price).div(yearAgoQuote.price).minus(1).toNumber() : null,
    }
  }).sort((a, b) => Number(b.value) - Number(a.value))
  const instrumentName = (id: string) => model.rows.instrument.find(i => i.id === id)?.name ?? id
  const cashAt = cashOf(model, info)
  const split = holdingHistory({
    months, total: month => accountWorth(model, month, info.row.id) ?? 0, held: holdingsOf(model, info), label: instrumentName,
    palette: shadesOf('var(--broker)'), color: 'var(--broker)', totalLabel: 'Value', cash: cashAt,
  })
  // The table and the chart share their colours: a holding wears the colour of its series.
  const holdings: BrokerDetail['holdings'] = held.map(({ key, lastTrade: _lastTrade, ...holding }) => {
    const color = split.colorOf(key)
    return { ...holding, ...(color ? { color } : {}) }
  })
  if (holdings.length) {
    // The rows add up to the account's value. Cash is listed only where a cash balance says so; what is then
    // left is named for what it is: the part of the value that the holdings at their prices do not explain.
    const rest = (name: string, kind: 'cash' | 'unexplained', figure: number, color: string | undefined) => holdings.push({
      name, units: null, price: null, value: amount(figure), share: value ? figure / value : 0, change: null, rest: kind, ...(color ? { color } : {}),
    })
    const known = cashAt(current)
    const left = value - sum(holdings.map(h => Number(h.value))) - (known === null ? 0 : whole(known))
    // Each row is rounded on its own: a difference that small is rounding. The cash row carries it, when there is one.
    const rounding = Math.abs(left) <= holdings.length
    if (known !== null) rest('Cash', 'cash', whole(known) + (rounding ? left : 0), split.cashColor)
    if (!rounding) rest(known === null ? REMAINDER_WITH_CASH : REMAINDER, 'unexplained', left, split.restColor ?? remainderOf('var(--broker)'))
  }
  const priced = held.flatMap(h => h.priced ? [h.priced] : []).sort()
  const pricing: BrokerDetail['pricing'] = priced.length
    ? { from: priced[0]!, to: priced.at(-1)!, lastTrade: held.every(h => !h.priced || h.lastTrade) } : undefined

  const year = Number(current.slice(0, 4))
  const quarters = [1, 4, 7, 10].map((start, index) => {
    const first = `${year}-${String(start).padStart(2, '0')}`
    const span = [0, 1, 2].map(k => addMonths(first, k)).filter(month => month <= current)
    return { label: 'Q' + (index + 1), opening: accountWorth(model, addMonths(first, -1), info.row.id) ?? 0, deposits: sum(span.map(deposits)) }
  })
  // The schablon tax is worked out in SEK and its allowance is a SEK amount. The quarter values here are in the base
  // currency, so an instance in another currency gets no estimate rather than one that mixes the two.
  const taxed = model.policy.baseCurrency === ISK_TAX_CURRENCY && (info.row.type === 'isk' || info.row.type === 'endowment_insurance')
  const rules = taxed ? ISK_TAX[year] : undefined
  const allowance = info.row.type === 'isk' ? rules?.allowance ?? 0 : 0
  const taxBase = sum(quarters.map(q => q.opening + q.deposits)) / 4
  const recent = moneyFlows(model, [info], 12)
  // The last twelve months as arithmetic: what it held, what was paid in and taken out, and the rest of the change.
  const window = months.slice(-12)
  const opening = accountWorth(model, addMonths(window[0]!, -1), info.row.id) ?? 0
  const moved = movedIn(model, own, window, isTransfer)
  const pastYear: BrokerDetail['year'] = !opening && !window.some(month => accountWorth(model, month, info.row.id)) ? null : {
    opening: amount(opening), paidIn: amount(moved.paidIn), takenOut: amount(moved.takenOut),
    growth: own.length ? amount(value - opening - whole(moved.paidIn) + whole(moved.takenOut)) : null,
  }
  return {
    ...base(model, [info]), kind: 'broker',
    yearChange: yearAgo ? value / yearAgo - 1 : null,
    series: split.series,
    history: months.map((month, index) => ({
      ...period(model, month), value: amount(accountWorth(model, month, info.row.id) ?? 0), deposits: amount(deposits(month)), values: split.values[index]!,
    })),
    holdings, ...(pricing ? { pricing } : {}), accountId: info.row.id,
    tax: !rules ? null : {
      label: info.row.type === 'isk' ? 'ISK tax' : 'KF tax',
      year, currency: ISK_TAX_CURRENCY, estimate: amount(Math.max(0, taxBase - allowance) * rules.schablonRate * rules.taxRate),
      quarters: quarters.map(q => ({ label: q.label, opening: amount(q.opening), deposits: amount(q.deposits) })),
      base: amount(taxBase), allowance: amount(allowance), schablonRate: rules.schablonRate, taxRate: rules.taxRate,
    },
    year: pastYear, flows: recent.rows, flowsOmitted: recent.omitted,
  }
}
const endOf = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
const capital = (text: string) => (text.charAt(0).toUpperCase() + text.slice(1)).replaceAll('_', ' ')

/* ── Crypto ───────────────────────────────────────────────────────────── */
/** The two largest coins keep the page's own pair of colours; the next ones are shades of the class colour. */
const COIN_COLORS = ['var(--crypto)', 'var(--eth-coin)', ...shadesOf('var(--crypto)').slice(2)]

function crypto(model: Model, infos: AccountInfo[]): CryptoDetail {
  const ids = new Set(infos.map(i => i.row.id))
  const current = model.currentMonth
  const total = worth(model, current, infos)
  const positionsAt = (month: string) => model.valuation(month).accounts.filter(a => ids.has(a.accountId))
    .flatMap(a => a.components.filter(c => c.kind === 'position' && c.included).map(c => ({ ...c, accountId: a.accountId })))
  const latest = positionsAt(current)
  const instrumentOf = (key: string) => model.rows.instrument.find(i => 'position:' + i.id === key)
  const keys = [...new Set(latest.map(c => c.key))]
    .sort((a, b) => sum(latest.filter(c => c.key === b).map(c => Number(c.baseValue))) - sum(latest.filter(c => c.key === a).map(c => Number(c.baseValue))))
  // Cost basis by the average-cost method: the value at the first tracked month is the opening basis,
  // money moved in adds to it, and money moved out removes basis in proportion to the value withdrawn.
  const first = model.months[0]!
  let invested = num(worth(model, first, infos))
  // Without an opening value or a purchase on record the cost is unknown: the page then says so, not "0".
  let costKnown = !invested.isZero()
  // Money moved without an exchange rate cannot be counted, so it leaves the cost unknown too.
  let unrated = false
  const own = rowsOf(model, infos)
  for (const month of model.months.slice(1)) {
    const moved = own.filter(m => m.effectiveDate.startsWith(month)
      && (m.flowType === 'transfer' || m.flowType === 'investment_reallocation'))
    // In the base currency, like the values they are set against.
    const inflow = moved.filter(m => Number(m.amount) > 0).reduce((s, m) => s.plus(baseAmount(model, m)), new Num(0))
    costKnown ||= moved.some(m => Number(m.amount) > 0)
    unrated ||= moved.some(m => Number(m.amount) !== 0 && baseAmount(model, m) === 0)
    const outflow = moved.filter(m => Number(m.amount) < 0).reduce((s, m) => s.minus(baseAmount(model, m)), new Num(0))
    const before = num(worth(model, addMonths(month, -1), infos)).plus(inflow)
    invested = invested.plus(inflow)
    if (outflow.gt(0) && before.gt(0)) invested = invested.times(new Num(1).minus(Num.min(1, outflow.div(before))))
  }
  if (unrated) costKnown = false
  const instrumentId = (key: string) => key.slice('position:'.length)
  const heldBy = infos.map(info => holdingsOf(model, info))
  const split = holdingHistory({
    months: model.months, total: month => worth(model, month, infos),
    held: (month) => {
      const known = heldBy.flatMap(held => held(month) ?? [])
      if (!known.length) return null
      const all = new Map<string, number>()
      for (const held of known) for (const [id, value] of held) all.set(id, (all.get(id) ?? 0) + value)
      return all
    },
    label: id => model.rows.instrument.find(i => i.id === id)?.symbol ?? id,
    palette: COIN_COLORS, color: 'var(--crypto)', totalLabel: 'Value',
  })
  const holdings = keys.map((key) => {
    const rows = latest.filter(c => c.key === key)
    const instrument = instrumentOf(key)!
    const units = rows.reduce((s, c) => s.plus(c.quantity ?? 0), new Num(0))
    const value = rows.reduce((s, c) => s.plus(c.baseValue ?? 0), new Num(0))
    const cost = total ? invested.times(value).div(total) : new Num(0)
    return {
      symbol: instrument.symbol, name: instrument.name, units: amount(units, 8),
      price: amount(units.isZero() ? 0 : value.div(units), 2), value: amount(value), share: total ? value.toNumber() / total : 0,
      averageCost: costKnown ? amount(units.isZero() ? 0 : cost.div(units), 0) : null, unrealised: costKnown ? amount(value.minus(cost)) : null,
      color: split.colorOf(instrumentId(key)) ?? OTHER_COLOR,
      locations: rows.map(c => {
        const account = infos.find(i => i.row.id === c.accountId)!
        return { name: locationName(account), units: amount(c.quantity ?? 0, 8), value: amount(c.baseValue ?? 0), share: total ? Number(c.baseValue) / total : 0 }
      }),
    }
  })
  const sources = sourceInfos(model, now())
  const recent = latestMovements(model, infos, 12)
  return {
    ...base(model, infos), kind: 'crypto',
    unrealised: costKnown && holdings.length ? amount(sum(holdings.map(h => Number(h.unrealised)))) : null,
    series: split.series,
    history: model.months.map((month, index) => ({ ...period(model, month), values: split.values[index]! })),
    holdings,
    // An emptied account is no longer a place where coins are held (a single-account page still shows its own).
    locations: infos.filter(info => infos.length === 1 || accountWorth(model, current, info.row.id) !== 0).map((info) => {
      const source = sources.find(s => s.accounts.includes(info))
      const coins = new Set(latest.filter(c => c.accountId === info.row.id).map(c => instrumentOf(c.key)?.chain))
      return {
        name: locationName(info), channel: info.row.type === 'crypto_exchange' ? 'Exchange · Spot' : 'Cold wallet · Read on-chain',
        value: amount(accountWorth(model, current, info.row.id) ?? 0),
        icon: info.row.type === 'crypto_exchange' ? 'exchange' as const : coins.has('bitcoin') && coins.size === 1 ? 'btc' as const : 'evm' as const,
        freshness: source?.state ?? 'ok', age: source?.age ?? '—',
      }
    }),
    movementsPeriod: recent.label,
    movements: recent.rows.map(m => ({
      date: dayYear(m.effectiveDate), type: m.flowType === 'transfer' ? 'Transfer' : capital(m.flowType),
      route: Number(m.amount) >= 0 ? `${counterpart(model, m)} → ${locationName(model.accounts.find(a => a.row.id === m.accountId)!)}`
        : `${locationName(model.accounts.find(a => a.row.id === m.accountId)!)} → ${counterpart(model, m)}`,
      quantity: `${Number(m.amount) >= 0 ? '+' : '−'}${new Intl.NumberFormat('sv-SE').format(Math.abs(Number(m.amount)))} ${m.unit}`,
    })),
  }
}
const locationName = (info: AccountInfo) => info.row.type === 'crypto_exchange' ? info.institution.name : info.short

/* ── P2P ──────────────────────────────────────────────────────────────── */
const BANDS: Record<string, string> = { '<=3m': '≤3 months', '3-6m': '3–6 months', '6-12m': '6–12 months', '>12m': '>12 months' }
const bandOrder = (key: string) => { const index = Object.keys(BANDS).indexOf(key); return index < 0 ? 99 : index }

function p2p(model: Model, infos: AccountInfo[]): P2PDetail {
  const ids = new Set(infos.map(i => i.row.id))
  const current = model.currentMonth
  const cutoff = endOf(current)
  // The newest statement of each account and currency: an export's last day differs between its currencies.
  const newest = new Map<string, Row<'loanBookStatement'>>()
  for (const s of model.rows.loanBookStatement) {
    if (!ids.has(s.accountId) || s.effectiveDate > cutoff) continue
    const key = `${s.accountId}|${s.currency}`
    if ((newest.get(key)?.effectiveDate ?? '') < s.effectiveDate) newest.set(key, s)
  }
  const latest = [...newest.values()]
  const at = asOfMonth(model, current)
  const fxOf = (currency: string) => resolveFx(fxInputs(model, current), currency, model.policy, at)?.rate ?? new Num(0)
  const inBase = (currency: string, value: string | Dec) => num(value as string).times(fxOf(currency))
  const inCurrency = (currency: string, pick: (s: Row<'loanBookStatement'>) => Dec) =>
    latest.filter(s => s.currency === currency).reduce((sum, row) => sum.plus(pick(row)), new Num(0))
  // One column per currency the book holds something in: the reporting currency first, then by code. A currency
  // whose statement is all zeros (a currency account that was emptied) has no column.
  const reporting = model.policy.baseCurrency
  const holds = (s: Row<'loanBookStatement'>) => !num(s.cash).isZero() || !num(s.principal).isZero() || !num(s.impairment).isZero()
  const currencies = [...new Set(latest.filter(holds).map(s => s.currency))].sort((a, b) => Number(b === reporting) - Number(a === reporting) || a.localeCompare(b))
  const line = (pick: (s: Row<'loanBookStatement'>) => Dec) => ({
    amounts: currencies.map(currency => inCurrency(currency, pick)),
    total: latest.reduce((s, row) => s.plus(inBase(row.currency, pick(row))), new Num(0)),
  })
  const rows: [string, ReturnType<typeof line>][] = [
    ['Uninvested cash', line(s => num(s.cash))], ['Principal', line(s => num(s.principal))], ['Impairment', line(s => num(s.impairment).neg())],
  ]
  const book = line(s => num(s.cash).plus(s.principal).minus(s.impairment))
  const late = latest.reduce((s, row) => s.plus(inBase(row.currency, num(row.latePrincipal))), new Num(0))
  const impairment = latest.reduce((s, row) => s.plus(inBase(row.currency, num(row.impairment))), new Num(0))
  const principal = rows[1]![1].total
  const performing = principal.minus(late).minus(impairment)
  /** Some statement says what is late or impaired: only then is there a status to show. */
  const statusKnown = latest.some(s => s.latePrincipal !== null || !num(s.impairment).isZero())

  // Interest: each month's own change of the loan book after flows (the waterfall's income line).
  const trail = model.months.slice(-12)
  // Only these accounts' lines are read, and they depend only on their own movements, movements naming them as
  // counterparty, and the other legs of their transfer groups (which decide internal vs external).
  const touches = (m: Model['movements'][number]) => ids.has(m.accountId) || (m.counterpartyAccountId !== undefined && ids.has(m.counterpartyAccountId))
  const groups = new Set(model.movements.flatMap(m => touches(m) && m.transferGroup ? [m.transferGroup] : []))
  const relevant = model.movements.filter(m => touches(m) || (m.transferGroup !== undefined && groups.has(m.transferGroup)))
  const interest = trail.map((month) => {
    const waterfall = buildWaterfall({
      opening: model.valuation(addMonths(month, -1)), closing: model.valuation(month),
      movements: relevant.filter(m => m.effectiveDate.startsWith(month)),
      fxRates: model.data.fxRates, policy: model.reportingPolicy, flowCoverage: [...ids],
    })
    const earned = waterfall.accounts.filter(a => ids.has(a.accountId)).reduce((s, a) => s.plus(a.lines.incomeAndPriceChange), new Num(0))
    return { ...period(model, month), values: [amount(earned)] }
  })
  const events = model.rows.loanBookEvent.filter(e => ids.has(e.accountId)).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
  const claim = events.find(e => e.kind === 'default')
  // Maturity bands are in the base currency, as statements state them; summed over the accounts that have them.
  const bands: Record<string, string> = {}
  for (const s of latest) {
    if (s.currency !== model.policy.baseCurrency || !s.maturityBands) continue
    for (const [band, value] of Object.entries(s.maturityBands)) bands[band] = num(bands[band] ?? '0').plus(value).toFixed()
  }
  const own = rowsOf(model, infos)
  const moved = movedIn(model, own, trail, isTransfer)
  const recent = moneyFlows(model, infos, 8)
  const valuedAt = model.rows.observation.filter(o => ids.has(o.accountId) && o.effectiveDate <= cutoff).map(o => o.effectiveDate).sort().at(-1)
  return {
    ...base(model, infos), kind: 'p2p',
    history: since(model, month => worth(model, month, infos) !== 0).map(month => ({ ...period(model, month), value: amount(worth(model, month, infos)) })),
    valuedAt: valuedAt ?? null,
    interestPeriod: `${shortYear(trail[0]!)} – ${shortYear(trail.at(-1)!)} · ${model.policy.baseCurrency}`,
    interestTotal: amount(sum(interest.map(i => Number(i.values[0])))),
    // Twelve months of nothing is not a history of interest: the page leaves the chart out.
    interest: interest.some(i => Number(i.values[0]) !== 0) ? interest : [],
    moved: { paidIn: amount(moved.paidIn), takenOut: amount(moved.takenOut) },
    flows: recent.rows, flowsPeriod: recent.label,
    // The loan book is what a statement says. Without one there is no balance, maturity or status to show; a
    // statement built from a platform's export (D-0035) has cash and principal and says nothing of what is late
    // or impaired, so those are left out rather than shown as 0.
    book: !latest.length ? null : {
      liquid: amount(rows[0]![1].total), overdue: statusKnown ? amount(late.plus(impairment)) : null,
      base: reporting, currencies,
      fx: currencies.filter(currency => currency !== reporting).map(currency => ({ pair: `${currency}/${reporting}`, rate: amount(fxOf(currency), 4) })),
      balances: [...rows.filter(([label]) => label !== 'Impairment' || !impairment.isZero()), ['Book value', book] as const].map(([label, values]) => ({
        label, amounts: values.amounts.map(value => amount(value, 2)), total: amount(values.total), ...(label === 'Book value' ? { isTotal: true } : {}),
      })),
      maturity: Object.entries(bands).sort(([a], [b]) => bandOrder(a) - bandOrder(b)).map(([key, value]) => ({ label: BANDS[key] ?? key, value: amount(value) })),
      states: !statusKnown ? [] : [
        { label: 'Performing', value: amount(performing), tone: 'performing' },
        { label: 'Late', value: amount(late), tone: 'late' },
        { label: 'Default', value: amount(impairment), tone: 'default' },
      ],
    },
    recovery: !events.length ? null : {
      // Shown under the status figures, which are in the base currency; the steps below are in the claim's own.
      recovered: amount(events.filter(e => e.kind === 'recovery').reduce((s, e) => s.plus(inBase(e.unit, e.amount)), new Num(0))),
      claim: claim ? `Claim ${claim.claimRef.replace(/^claim-/, '')} · ${claim.unit}` : '',
      steps: events.filter(e => !claim || e.claimRef === claim.claimRef).map(e => e.kind === 'default'
        ? { date: e.effectiveDate.slice(0, 7), event: 'Default', amount: amount(e.amount), tone: 'default' as const }
        : e.kind === 'recovery'
          ? { date: e.effectiveDate.slice(0, 7), event: 'Recovered · cash', amount: amount(e.amount), signed: true, tone: 'recovered' as const }
          : { date: e.effectiveDate.slice(0, 7), event: 'Unrecovered · written off', amount: amount(e.amount), tone: 'written-off' as const }),
    },
  }
}

/* ── Physical ─────────────────────────────────────────────────────────── */
const METHOD: Record<string, string> = { straight_line: 'Straight-line', comps: 'Comps', manual: 'Manual', declining_balance: 'Declining balance' }

/**
 * The register items of these accounts with their engine assets, events and ownership interests: the same mapping
 * (`loadValuationData` → `registerInputs`) the month valuation and closes use, so the register adds up to the class.
 */
function registerInputs(model: Model, infos: AccountInfo[]) {
  const ids = new Set(infos.map(i => i.row.id))
  const rows = new Map(model.rows.asset.filter(a => ids.has(a.accountId)).map(a => [a.id, a]))
  const assets: (Asset & { row: Row<'asset'> })[] = (model.data.assets ?? []).filter(a => rows.has(a.id)).map(a => ({ ...a, row: rows.get(a.id)! }))
  const events: AssetEvent[] = (model.data.assetEvents ?? []).filter(e => rows.has(e.assetId))
  const interests: OwnershipInterest[] = (model.data.ownershipInterests ?? []).filter(o => o.target.kind === 'asset' && rows.has(o.target.id))
  return { assets, events, interests, owners: [...new Set(infos.map(i => i.row.holderEntityId))] }
}

function physical(model: Model, infos: AccountInfo[]): PhysicalDetail {
  const { assets, events, interests, owners } = registerInputs(model, infos)
  const policy = { ...model.reportingPolicy, ownerIds: owners }
  const valueAt = (asset: Asset, month: string) => valueAsset(asset, events, {
    cutoff: monthEndCutoff(month, model.policy.timezone), inputCutoff: model.builtAt.toISOString(), policy, ownershipInterests: interests,
  })
  const current = model.currentMonth
  const costAt = (month: string) => sum(assets.map(asset => {
    const valued = valueAt(asset, month)
    return num(valued.acquisitionBasis).times(valued.ownershipShare).toNumber()
  }))
  const register = assets.map(asset => ({ asset, valued: valueAt(asset, current) })).filter(({ valued }) => num(valued.quantity).gt(0))
  const first = model.months[0]!
  const shareOf = (assetId: string) => Number(interests.find(o => o.target.id === assetId && owners.includes(o.ownerId))?.share ?? 1)
  // The register is in the currency its items were bought in: cost, value, events and comps are never converted.
  // Items in several currencies are summed as they are, and the label then names them all.
  const units = [...new Set(assets.map(asset => asset.row.unit))].sort()
  const eventRows: (PhysicalDetail['events'][number] & { currency: string })[] = []
  for (const asset of assets) {
    const share = shareOf(asset.id)
    for (const e of model.rows.assetEvent.filter(row => row.assetId === asset.id && row.effectiveDate.slice(0, 7) >= first)) {
      const owned = (value: string | null) => num(value).times(share).toNumber()
      if (e.kind === 'buy') {
        const qty = Number(e.quantity ?? asset.row.quantity)
        eventRows.push({ date: e.effectiveDate, currency: asset.row.unit, type: 'Bought', item: qty > 1 ? `${asset.name}s ×${qty}` : asset.name, amount: amount(owned(e.amount)) })
      } else if (e.kind === 'sale') {
        eventRows.push({ date: e.effectiveDate, currency: asset.row.unit, type: 'Sold', item: asset.name, amount: amount(owned(e.amount)),
          gain: amount(owned(e.amount) - owned(e.carryingAmount)), carrying: amount(owned(e.carryingAmount)) })
      } else if (e.kind === 'write_off') {
        const cause = e.evidence?.split(',')[0]?.trim()
        eventRows.push({ date: e.effectiveDate, currency: asset.row.unit, type: 'Write-off', item: cause ? `${asset.name} · ${cause}` : asset.name,
          amount: amount(-owned(e.carryingAmount)), signed: true, tone: 'loss' })
      } else if (e.kind === 'insurance_claim') {
        eventRows.push({ date: e.effectiveDate, currency: asset.row.unit, type: 'Claimed', item: 'Insurance', amount: amount(owned(e.amount)) })
      } else if (e.kind === 'insurance_payout') {
        eventRows.push({ date: e.effectiveDate, currency: asset.row.unit, type: 'Settled', item: 'Insurance', amount: amount(owned(e.amount)), signed: true, tone: 'credit' })
      }
    }
  }
  eventRows.sort((a, b) => b.date.localeCompare(a.date))
  const compsAsset = assets.find(a => model.rows.assetEvent.some(e => e.assetId === a.id && e.kind === 'comps'))
  const compsRows = compsAsset ? model.rows.assetEvent.filter(e => e.assetId === compsAsset.id && e.kind === 'comps')
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)) : []
  const prices = compsRows.map(e => Number(e.amount)).sort((a, b) => a - b)
  const median = prices.length ? (prices.length % 2 ? prices[(prices.length - 1) / 2]! : (prices[prices.length / 2 - 1]! + prices[prices.length / 2]!) / 2) : 0
  const per = compsRows[0]?.evidence?.match(/price per (\w+)/i)?.[1]?.toUpperCase()
  const classRollup = infos.length === model.accounts.filter(a => a.cls === 'physical').length
  return {
    ...base(model, infos), kind: 'physical', registerCurrency: units.join(' + ') || model.policy.baseCurrency,
    cost: amount(sum(register.map(({ valued }) => num(valued.acquisitionBasis).times(valued.ownershipShare).toNumber()))),
    history: model.months.map(month => ({
      ...period(model, month),
      value: amount(classRollup ? monthTotals(model, month).assets.physical : worth(model, month, infos)),
      cost: amount(costAt(month)),
      events: eventRows.filter(e => e.date.startsWith(month)).map(({ type, amount: figure, signed, currency }) => ({ type, amount: figure, currency, ...(signed ? { signed } : {}) })),
    })),
    register: register.map(({ asset, valued }) => {
      const method = String(((asset.row.depreciationRule ?? {}) as Record<string, unknown>).method ?? 'manual')
      return {
        name: asset.name, qty: Number(valued.quantity), share: Number(valued.ownershipShare), bought: asset.row.purchaseDate,
        cost: amount(num(valued.acquisitionBasis).times(valued.ownershipShare)), method: METHOD[method] ?? capital(method),
        ...(method === 'comps' ? { evidence: true } : {}), value: amount(valued.ownedValue),
      }
    }),
    events: eventRows,
    comps: !compsAsset || !compsRows.length ? null : {
      label: `${compsAsset.name.replace(/ rig$/i, '')} · ${compsAsset.row.unit}/${per ?? 'unit'}`,
      median: amount(median),
      rows: compsRows.map(e => ({ date: e.effectiveDate, platform: e.evidence?.split(' listing')[0] ?? '', price: amount(e.amount ?? 0) })),
    },
  }
}

/* ── Bank ─────────────────────────────────────────────────────────────── */
/**
 * When interest accrued by a day is paid out: Swedish savings accounts credit the year's interest on
 * 31 December, so that day of the same year (D-0030; the account has no setting for another date yet).
 */
const nextPayout = (day: string) => `${day.slice(0, 4)}-12-31`
const POCKET_COLORS = ['var(--cash)', '#608d80', '#a8bfb7', '#7f9d94', '#c4d3ce']
const MOVEMENT_TYPE: Record<string, string> = {
  spending: 'Card', transfer: 'Transfer', interest: 'Interest', income: 'Income', refund: 'Credit', tax: 'Tax', dividend: 'Dividend',
  debt_principal: 'Loan', investment_reallocation: 'Investment', fee: 'Fee',
}

/**
 * What an account's statements list completely (`coverage_interval`, D-0027): the first and the last day covered,
 * and how many whole months in between no complete statement reaches. Undefined when none is on record.
 */
function statementSpan(model: Model, info: AccountInfo): BankDetail['statements'] {
  const spans = model.rows.coverageInterval.filter(c => c.complete && c.accountId === info.row.id)
  if (!spans.length) return undefined
  const from = spans.map(c => c.from).sort()[0]!, to = spans.map(c => c.to).sort().at(-1)!
  let missing = 0
  // The months strictly between the first and the last: those two are covered as far as their statements go.
  for (let month = addMonths(from.slice(0, 7), 1); month < to.slice(0, 7); month = addMonths(month, 1)) {
    if (!spans.some(c => c.from <= `${month}-01` && c.to >= endOf(month))) missing++
  }
  return { from, to, missing }
}

function bank(model: Model, infos: AccountInfo[]): BankDetail {
  const ids = new Set(infos.map(i => i.row.id))
  const current = model.currentMonth
  // A loan page shows what is owed as positive figures.
  const liability = infos[0]!.cls === 'loan'
  const sign = liability ? -1 : 1
  const nativesAt = (month: string) => {
    const totals = new Map<string, { amount: Dec; base: Dec; fx?: string }>()
    for (const valued of model.valuation(month).accounts.filter(a => ids.has(a.accountId) && a.value !== null)) {
      for (const n of valued.native) {
        const entry = totals.get(n.currency) ?? { amount: new Num(0), base: new Num(0) }
        totals.set(n.currency, { amount: entry.amount.plus(n.amount), base: entry.base.plus(n.baseValue), fx: entry.fx ?? n.fxRate })
      }
    }
    return totals
  }
  const months = since(model, month => worth(model, month, infos) !== 0)
  const natives = new Map(months.map(month => [month, nativesAt(month)]))
  const latest = natives.get(current) ?? nativesAt(current)
  const baseCurrency = model.policy.baseCurrency
  // Only currencies that ever held something: a currency the account merely can hold is not history.
  const everHeld = new Set([...natives.values()].flatMap(month => [...month].filter(([, entry]) => !entry.amount.isZero()).map(([currency]) => currency)))
  const size = (currency: string) => latest.get(currency)?.base ?? new Num(0)
  const currencies = [...everHeld].sort((a, b) => (a === baseCurrency ? -1 : b === baseCurrency ? 1 : size(b).comparedTo(size(a)) || a.localeCompare(b)))
  const colorOf = (currency: string) => POCKET_COLORS[currencies.indexOf(currency)] ?? POCKET_COLORS.at(-1)!
  const pockets = currencies.filter(currency => latest.has(currency) && !latest.get(currency)!.amount.isZero()).map((currency) => {
    const entry = latest.get(currency)!
    return { currency, native: amount(entry.amount, 2), fx: amount(entry.fx ?? 1, 4), sek: amount(entry.base), color: colorOf(currency) }
  })
  // Currencies are rounded separately; the first one carries the residual so they add up to the value.
  const value = sign * worth(model, current, infos)
  if (pockets.length) pockets[0]!.sek = amount(value - sum(pockets.slice(1).map(p => Number(p.sek))))
  const year = current.slice(0, 4)
  const interest = rowsOf(model, infos).filter(m => m.flowType === 'interest' && m.effectiveDate.startsWith(year))
  const heldAt = model.rows.observation.filter(o => ids.has(o.accountId)).map(o => o.effectiveDate).sort().at(-1) ?? endOf(current)
  const at = asOfMonth(model, current)
  const fxOf = (currency: string) => resolveFx(fxInputs(model, current), currency, model.policy, at)?.rate ?? new Num(0)
  // One account: its latest movements. Several (the cash class split): this month's.
  const recent = infos.length === 1 ? latestMovements(model, infos)
    : { rows: movementsIn(model, infos, current).slice(0, 6), label: MONTH[Number(current.slice(5, 7)) - 1]! }
  // Interest the bank has added up and not paid out (D-0030): inside the value, apart from what can be withdrawn.
  const accruedAt = (month: string) => sum(infos.map(info => accountAccrued(model, month, info.row.id)))
  const accrued = accruedAt(current)
  const before = addMonths(current, -12)
  const then = infos.map(info => accountWorth(model, before, info.row.id)).filter(value => value !== null)
  // One account's page says what moved in and out, month by month, and what its statements cover. On a loan a
  // movement above zero is money borrowed and one below is a repayment.
  const single = infos.length === 1
  const own = single ? rowsOf(model, infos) : []
  const moved = model.months.slice(-12).map(month => ({ ...splitMonth(month), ...movedIn(model, own, [month]) }))
  const statements = single ? statementSpan(model, infos[0]!) : undefined
  return {
    ...base(model, infos), kind: 'bank', value: amount(value), ...(liability ? { liability } : {}),
    ...(accrued ? { accrued: { amount: amount(accrued), available: amount(value - accrued), paidOn: nextPayout(heldAt) } } : {}),
    interestYtd: amount(sum(interest.map(m => baseAmount(model, m)))), heldAt,
    yearAgo: months.includes(before) && then.length ? amount(sign * sum(then)) : null,
    moved: moved.some(month => month.paidIn || month.takenOut)
      ? moved.map(({ paidIn, takenOut, ...month }) => ({ ...month, paidIn: amount(paidIn), takenOut: amount(takenOut) })) : [],
    ...(statements ? { statements } : {}),
    pockets,
    series: currencies.map(currency => ({ label: currency, color: liability ? 'var(--quiet)' : colorOf(currency) })),
    history: months.map((month) => {
      const part = accruedAt(month)
      return {
        ...period(model, month), values: currencies.map(currency => amount(natives.get(month)!.get(currency)?.base ?? 0)),
        ...(part ? { accrued: amount(part) } : {}),
      }
    }),
    movementsPeriod: recent.label,
    movements: recent.rows.map(m => ({
      date: m.effectiveDate, name: m.flowType === 'transfer' ? counterpart(model, m) : m.counterparty ?? m.description,
      type: MOVEMENT_TYPE[m.flowType] ?? capital(m.flowType), currency: m.unit, native: amount(m.amount, 2),
      sek: amount(num(m.amount).times(m.unit === baseCurrency ? 1 : fxOf(m.unit))), ...(m.flowType === 'transfer' ? { transfer: true } : {}),
    })),
  }
}

/* ── Class ────────────────────────────────────────────────────────────── */
/** Health of everything in the class that is still open: the worst state wins. */
function classStatus(model: Model, infos: AccountInfo[]): DetailStatus {
  const open = infos.filter(info => !isClosed(model, info))
  const sources = sourceInfos(model, now()).filter(source => !source.closed && source.accounts.some(a => open.includes(a)))
  const blocked = sources.filter(source => source.state === 'action'), stale = sources.filter(source => source.state === 'stale')
  const recorded = sources.flatMap(source => source.latestRecorded ? [source.latestRecorded] : []).sort().at(-1)
  const names = (list: typeof sources) => list.map(source => source.name).join(', ')
  return {
    tone: blocked.length ? 'action' : stale.length ? 'stale' : sources.length ? 'ok' : null,
    label: blocked.length ? 'Login needed · ' + names(blocked) : stale.length ? 'Out of date · ' + names(stale)
      : sources.length ? 'Up to date' : 'No open accounts',
    ...(recorded ? { snapshot: isoWithOffset(new Date(recorded), model.policy.timezone) } : {}),
  }
}

/**
 * The accounts of a class as its charts show them, on the class page and in the Overview's drill-down: ranked
 * by what they hold now (then by their peak), the largest named in shades of the class colour and the rest
 * summed as "Other accounts". A series leads to its account's page, "Other accounts" to the class page. Null
 * for a class without accounts.
 */
function classAccounts(model: Model, cls: ClassKey) {
  const members = model.accounts.filter(a => a.cls === cls)
  if (!members.length) return null
  const sign = cls === 'loan' ? -1 : 1
  const current = model.currentMonth
  const valueAt = (info: AccountInfo, month: string) => sign * (accountWorth(model, month, info.row.id) ?? 0)
  const months = since(model, month => members.some(info => valueAt(info, month) !== 0))
  const held = new Map(members.map(info => [info, valueAt(info, current)]))
  const peak = new Map(members.map(info => [info, Math.max(...months.map(month => Math.abs(valueAt(info, month))))]))
  const ranked = [...members].sort((a, b) => held.get(b)! - held.get(a)! || peak.get(b)! - peak.get(a)! || a.row.name.localeCompare(b.row.name))
  const charted = ranked.filter(info => peak.get(info)! > 0)
  const color = cls === 'loan' ? 'var(--quiet)' : `var(--${cls})`
  const shades = shadesOf(color)
  const named = charted.slice(0, charted.length > shades.length ? shades.length - 1 : shades.length)
  const rest = charted.slice(named.length)
  // The short name, unless two accounts of the class share it ("Savings" at two banks).
  const label = (info: AccountInfo) => members.filter(other => other.short === info.short).length > 1 ? info.row.name : info.short
  const series: SeriesKey[] = [
    ...named.map((info, index) => ({ label: label(info), color: shades[index]!, href: accountHref(info) })),
    ...(rest.length ? [{ label: `Other accounts (${rest.length})`, color: OTHER_COLOR, href: classHref(cls) }] : []),
  ]
  /** A month's value per series. */
  const valuesAt = (month: string) => [...named.map(info => valueAt(info, month)), ...(rest.length ? [sum(rest.map(info => valueAt(info, month)))] : [])]
  return { members, sign, current, valueAt, months, held, ranked, color, shades, named, rest, label, series, valuesAt }
}

/** The part of a class's month-end that no account on record explains. */
const UNSPLIT = 'Not split by account'

/**
 * A class's month-ends split by account, for the Overview's drill-down: the series of the class page over the
 * months of the Overview's history. Each month adds up to the class's value on the Overview (for a closed month
 * the published figure), so a column there keeps its height when it is split. Accounts that add up to more
 * than that figure are scaled to fit. What they leave of it (a close published without them, cash on its way
 * between own accounts) is "Not split by account". An account below zero has no segment.
 */
function classHistory(model: Model, cls: AssetClass): ClassHistory | null {
  const found = classAccounts(model, cls)
  if (!found) return null
  const months = model.months.map((month) => {
    const total = Math.max(0, monthTotals(model, month).assets[cls])
    const parts = found.valuesAt(month).map(value => Math.max(0, value))
    const split = sum(parts)
    // Each account is rounded on its own: a difference that small is rounding, not a part of its own.
    const fits = split > total || Math.abs(total - split) <= Math.max(1, parts.filter(Boolean).length)
    const values = (fits && split ? parts.map(value => value * total / split) : parts).map(Math.round)
    let rest = fits ? 0 : total - split
    // The largest account carries what the rounding left; without one, the month is not split at all.
    const largest = values.indexOf(Math.max(...values))
    if (values[largest]) values[largest]! += total - rest - sum(values)
    else rest = total - sum(values)
    return { month, values, rest }
  })
  const unsplit = months.some(month => month.rest > 0)
  return {
    asset: cls, path: classHref(cls),
    series: [...found.series, ...(unsplit ? [{ label: UNSPLIT, color: undividedOf(found.color) }] : [])],
    history: months.map(({ month, values, rest }) => ({
      ...period(model, month), values: [...values, ...(unsplit ? [rest] : [])].map(value => amount(value)),
    })),
  }
}

/**
 * A class page: the sum, each account's month-end values side by side (the chart stacks them) and the accounts
 * with links to their own pages. Accounts closed earlier stay in the history they were part of.
 */
function classDetail(model: Model, cls: ClassKey): ClassDetail | null {
  const found = classAccounts(model, cls)
  if (!found) return null
  const { members, sign, current, valueAt, months, held, ranked, shades, named, rest, label, series, valuesAt } = found
  // Transfers on their way between own accounts belong to the class but to no account.
  const inTransit = cls === 'cash' ? Number(amount(model.valuation(current).totals.inTransit)) : 0
  const total = sum(held.values()) + inTransit
  const before = addMonths(current, -12)
  const sources = sourceInfos(model, now())
  const yearAgoOf = (info: AccountInfo) => {
    const then = months.includes(before) ? accountWorth(model, before, info.row.id) : null
    return then === null ? null : amount(sign * then)
  }
  const accounts: ClassAccount[] = ranked.map((info) => {
    const source = sources.find(s => s.accounts.includes(info))
    const at = named.indexOf(info)
    const part = accountAccrued(model, current, info.row.id)
    return {
      id: info.row.id, name: label(info), institution: info.institution.name, href: accountHref(info),
      value: amount(held.get(info)!), ...(part ? { accrued: amount(part) } : {}),
      share: total ? held.get(info)! / total : 0, yearAgo: yearAgoOf(info),
      freshness: source?.state ?? 'ok', age: source?.age ?? '—',
      ...(isClosed(model, info) ? { closed: info.row.closedOn!.slice(0, 7) } : {}),
      ...(at >= 0 ? { color: shades[at]! } : rest.includes(info) ? { color: OTHER_COLOR } : {}),
    }
  })
  const open = members.filter(info => !isClosed(model, info))
  const currencies = cls === 'cash' && open.length ? bank(model, open).pockets : []
  const coins = cls === 'crypto' && open.length ? crypto(model, open) : null
  const classPart = sum(accounts.map(row => Number(row.accrued ?? 0)))
  return {
    id: GROUP[cls].anchor, path: classHref(cls), kind: 'class', asset: cls, title: GROUP[cls].label, group: GROUP[cls], status: classStatus(model, members),
    value: amount(total),
    yearAgo: months.includes(before) ? amount(sum(members.map(info => valueAt(info, before)))) : null,
    ...(classPart ? { accrued: amount(classPart) } : {}),
    series,
    history: months.map(month => ({ ...period(model, month), values: valuesAt(month).map(value => amount(value)) })),
    accounts,
    ...(currencies.length > 1 ? { currencies } : {}),
    ...(coins?.holdings.length ? { coins: coins.holdings.map(coin => ({
      symbol: coin.symbol, name: coin.name, units: coin.units, value: coin.value, share: coin.share, color: coin.color,
    })) } : {}),
  }
}

/* ── Company ──────────────────────────────────────────────────────────── */
// db company_statement_line uses natural signs: balance lines are closing balances in their normal
// direction (assets, equity and liabilities positive); P&L lines are the month's amount with revenue
// positive and costs negative. Statement rows keep those signs (expenses show negative); `results.costs`
// is the positive cost total, −Σ(non-revenue P&L lines).
const ASSET_SECTIONS: [string, string][] = [
  ['fixedAssets', 'Fixed assets'], ['inventoryReceivables', 'Receivables'], ['shortTermInvestments', 'Short-term investments'],
  ['cashAndBank', 'Cash & bank'],
]
// Every equity section the SIE importer writes (sie4-types EQUITY_SECTIONS): book equity is their sum.
const EQUITY_SECTIONS: [string, string][] = [
  ['shareCapital', 'Share capital'], ['shareholderContributions', 'Contributions'], ['retainedEarnings', 'Retained earnings'],
  ['priorYearResult', 'Prior results'], ['otherEquity', 'Other equity'], ['currentYearResult', 'Result YTD'],
]
/** Earned equity before this year: retained earnings, undisposed prior-year results and other equity. */
const EARNED_SECTIONS = ['retainedEarnings', 'priorYearResult', 'otherEquity']
const LIABILITY_SECTIONS = ['untaxedReserves', 'provisions', 'longTermLiabilities', 'currentLiabilities']
// Every P&L section the SIE importer writes (sie4-types PROFIT_AND_LOSS_SECTIONS: goods, financial incl. appropriations,
// tax) plus the demo dataset's materials and appropriations. A section missing here drops out of the monthly result.
const COST_SECTIONS: [string, string][] = [
  ['goods', 'Goods'], ['materials', 'Materials'], ['otherExternal', 'External costs'], ['personnel', 'Personnel'], ['depreciation', 'Depreciation'],
  ['financial', 'Financial items'], ['appropriations', 'Appropriations'], ['tax', 'Tax'],
]
const PROFIT_SECTIONS = new Set(['revenue', ...COST_SECTIONS.map(([key]) => key)])

function company(model: Model, info: AccountInfo): CompanyDetail {
  const entity = companyEntityOf(model, info)
  const lines = model.rows.companyStatementLine.filter(l => l.companyEntityId === entity?.id && l.periodMonth.slice(0, 7) <= model.currentMonth)
  const months = [...new Set(lines.map(l => l.periodMonth.slice(0, 7)))].sort()
  const latest = months.at(-1) ?? model.currentMonth
  const year = Number(latest.slice(0, 4))
  const columns = months.filter(m => m.startsWith(String(year)))
  const at = (month: string) => lines.filter(l => l.periodMonth.startsWith(month))
  const section = (month: string, key: string) => at(month).filter(l => l.section === key).reduce((s, l) => s + Number(l.amount), 0)
  const equityAt = (month: string) => sum(EQUITY_SECTIONS.map(([key]) => section(month, key)))
  // Columns: income is revenue plus any positive non-revenue P&L line (e.g. a holding's securities
  // result); costs are the negative lines as a positive figure. Income − costs = the month's result.
  const income = (month: string) => sum(at(month).filter(l => PROFIT_SECTIONS.has(l.section) && (l.section === 'revenue' || Number(l.amount) > 0)).map(l => Number(l.amount)))
  const costs = (month: string) => -sum(at(month).filter(l => PROFIT_SECTIONS.has(l.section) && l.section !== 'revenue' && Number(l.amount) < 0).map(l => Number(l.amount)))
  const nonRevenue = (month: string) => sum(at(month).filter(l => PROFIT_SECTIONS.has(l.section) && l.section !== 'revenue').map(l => Number(l.amount)))
  const result = (month: string) => sum(at(month).filter(l => PROFIT_SECTIONS.has(l.section)).map(l => Number(l.amount)))
  const values = (pick: (month: string) => number) => columns.map(month => amount(pick(month)))
  const children = (keys: string[]) => {
    const accounts = [...new Map(lines.filter(l => keys.includes(l.section)).map(l => [l.basAccount, l.label])).entries()].sort()
    return accounts.map(([bas, label]) => ({ label, values: values(month => at(month).filter(l => l.basAccount === bas).reduce((s, l) => s + Number(l.amount), 0)) }))
  }
  const present = (key: string) => lines.some(l => l.section === key)
  const assetRows: StatementRow[] = ASSET_SECTIONS.filter(([key]) => present(key)).map(([key, label]) => {
    const kids = children([key])
    return { label, values: values(month => section(month, key)), ...(kids.length > 1 ? { children: kids } : {}) }
  })
  const totalAssets = (month: string) => sum(ASSET_SECTIONS.map(([key]) => section(month, key)))
  const liabilities = (month: string) => sum(LIABILITY_SECTIONS.map(key => section(month, key)))
  const retained = sum(EARNED_SECTIONS.map(key => section(latest, key)))
  const equityChildren = EQUITY_SECTIONS.filter(([key]) => present(key)).map(([key, label]) => ({
    label: key === 'retainedEarnings' && section(latest, key) < 0 ? 'Prior losses' : label, values: values(month => section(month, key)),
  }))
  const costRows = COST_SECTIONS.filter(([key]) => present(key)).map(([key, label]) => ({ label, values: values(month => section(month, key)) }))
  const hasFinancial = present('financial')
  const value = accountWorth(model, model.currentMonth, info.row.id) ?? 0
  const closing = equityAt(latest)
  // Opening: the last statement before the year, else (first year of the books) the first month before its result.
  const priorMonth = months.filter(m => m < `${year}-01`).at(-1)
  const openingMonth = priorMonth ?? columns[0] ?? latest
  const opening = equityAt(openingMonth) - (priorMonth ? 0 : section(openingMonth, 'currentYearResult'))
  const paidIn = section(latest, 'shareholderContributions') + section(latest, 'shareCapital')
    - section(openingMonth, 'shareholderContributions') - section(openingMonth, 'shareCapital')
  // The year's result is the change in 2099 (transferred plus not yet transferred), which equals the sum of the months.
  const ytd = section(latest, 'currentYearResult')
  const resultYear = ytd
  const dividends = opening + paidIn + resultYear - closing
  const ownership = Number(model.rows.ownershipInterest.find(o => o.entityId === entity?.id && o.holderEntityId === info.row.holderEntityId)?.share ?? 1)
  const net = Number(wealthMonth(model, model.currentMonth).net)
  const complete = at(latest).every(l => l.complete)
  const importRef = at(latest).find(l => l.importRef)?.importRef
  const imported = model.rows.importFile.find(f => f.id === importRef)?.createdAt
  const closingStep: BridgeStep = { label: 'Closing', amount: amount(closing), total: true }
  return {
    ...base(model, [info]), kind: 'company',
    status: {
      tone: complete ? 'ok' : 'stale', label: complete ? 'Closed' : 'Preliminary',
      ...(imported ? { snapshot: isoWithOffset(new Date(isoInstant(imported)), model.policy.timezone) } : {}),
    },
    year, currency: at(latest)[0]?.unit ?? model.policy.baseCurrency, resultYtd: amount(ytd), ownership, netShare: net ? value / net : 0,
    bridge: {
      year: [
        { label: 'Opening', amount: amount(opening), total: true },
        { label: 'Paid in', amount: amount(paidIn) },
        { label: 'Result', amount: amount(resultYear) },
        { label: 'Dividends', amount: amount(-dividends) },
        closingStep,
      ],
      life: [
        { label: 'Capital', amount: amount(section(latest, 'shareCapital')) },
        { label: 'Paid in', amount: amount(section(latest, 'shareholderContributions')) },
        { label: retained < 0 ? 'Losses' : 'Retained', amount: amount(retained) },
        { label: 'Result', amount: amount(ytd) },
        closingStep,
      ],
    },
    results: columns.map(month => ({
      label: MON[Number(month.slice(5, 7)) - 1]!, revenue: amount(income(month)), costs: amount(costs(month)), result: amount(result(month)),
    })),
    columns: columns.map(month => MON[Number(month.slice(5, 7)) - 1]!),
    statements: {
      balance: [
        ...assetRows,
        { label: 'Total assets', values: values(totalAssets), total: true },
        { label: 'Book equity', values: values(equityAt), children: equityChildren },
        { label: 'Liabilities', values: values(liabilities), children: children(LIABILITY_SECTIONS) },
        { label: 'Equity & liabilities', values: values(month => equityAt(month) + liabilities(month)), total: true },
      ],
      profit: [
        { label: 'Revenue', values: values(month => section(month, 'revenue')) },
        { label: hasFinancial ? 'Costs & financial items' : 'Expenses', values: values(nonRevenue), children: costRows },
        { label: 'Net result', values: values(result), total: true },
        { label: 'Result YTD', values: values(month => section(month, 'currentYearResult')), total: true },
      ],
    },
  }
}
