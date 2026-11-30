/**
 * Page read models for Overview, Accounts, Cash flow, Planning, Data and the top bar. Every response
 * satisfies `shared/types/dashboard.ts` unchanged.
 */
import type {
  AccountGroup, AccountRow, AccountsResponse, AssetClass, AssetClassInfo, CashflowResponse, CoverageState, DataResponse,
  MetaResponse, OverviewResponse, OwnRule, PlanningResponse, UnclassifiedText, WealthMonth,
} from '../../shared/types/dashboard'
import { Num, movementFx, normalizePolicy } from '@watchfloor/domain'
import { MON, MONTH } from '../../shared/utils/format'
import { defaultAssumptions, loadAssumptions } from './assumptions'
import { isoWithOffset, now } from './clock'
import { demoMode } from './db'
import { flowSummary, milestones, spendingTags } from './flows'
import { forecast, independence, type ForecastRow } from './forecast'
import {
  CLASS_ORDER, accountAccrued, accountWorth, amount, classAccrued, closedMonths, gapAccount, isClosed, monthTotals, splitMonth,
  type AccountInfo, type ClassKey, type Model,
} from './model'
import { OWN_RULE_FLOWS, textPattern } from './rules'
import { liveSources, sourceInfos } from './sources'

/** Fixed order = stack order, bottom → top. Colour follows the class, never its rank. */
export const CLASSES: AssetClassInfo[] = [
  { key: 'cash', label: 'Cash', name: 'Cash & savings', liquid: true },
  { key: 'broker', label: 'Brokerage', name: 'Brokerage', liquid: true },
  { key: 'company', label: 'Companies', name: 'Private companies', liquid: false },
  { key: 'p2p', label: 'P2P', name: 'P2P lending', liquid: false },
  { key: 'physical', label: 'Physical', name: 'Physical assets', liquid: false },
  { key: 'crypto', label: 'Crypto', name: 'Crypto', liquid: true },
]
const GROUPS: Record<ClassKey, { id: string; label: string }> = {
  cash: { id: 'cash', label: 'Cash & savings' }, broker: { id: 'brokerage', label: 'Brokerage' },
  company: { id: 'companies', label: 'Companies' }, p2p: { id: 'p2p', label: 'P2P' }, physical: { id: 'physical', label: 'Physical' },
  crypto: { id: 'crypto', label: 'Crypto' }, loan: { id: 'liabilities', label: 'Liabilities' },
}
const monthLabel = (key: string) => `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`

export function wealthMonth(model: Model, month: string): WealthMonth {
  const totals = monthTotals(model, month)
  const net = CLASS_ORDER.reduce((sum, key) => sum + totals.assets[key], 0) - totals.debt
  return {
    ...splitMonth(month), state: totals.state, ...(totals.revised ? { revised: true } : {}),
    assets: Object.fromEntries(CLASS_ORDER.map(key => [key, amount(totals.assets[key])])) as WealthMonth['assets'],
    debt: amount(totals.debt), net: amount(net),
    ...(totals.gap ? { gap: totals.gap } : {}),
  }
}

const forecastMonth = (row: ForecastRow): WealthMonth => ({
  ...splitMonth(row.month), state: 'plan',
  assets: Object.fromEntries(CLASS_ORDER.map(key => [key, amount(row.assets[key])])) as WealthMonth['assets'],
  debt: amount(row.debt), net: amount(row.net),
})

/** Overview forecast inputs: the open month as start, flows from the closed-month window. */
function forecastPaths(model: Model, history: WealthMonth[], horizon: number) {
  const assumptions = loadAssumptions(model)
  const latest = history.at(-1)!
  if (!assumptions) return null
  const flows = flowSummary(model)
  const start = {
    month: model.currentMonth, debt: Number(latest.debt),
    assets: Object.fromEntries(CLASS_ORDER.map(key => [key, Number(latest.assets[key])])) as Record<AssetClass, number>,
  }
  return {
    assumptions,
    paths: forecast({ start, horizon, assumptions, amortization: flows.amortization.toNumber(), p2pWindDown: flows.p2pWindDown.toNumber() }),
  }
}

/* ── Overview ─────────────────────────────────────────────────────────── */
export function overview(model: Model): OverviewResponse {
  const at = now()
  const history = model.months.map(month => wealthMonth(model, month))
  const latest = history.at(-1)!, previous = history.at(-2) ?? latest, yearAgo = history.at(-13) ?? history[0]!
  const near = forecastPaths(model, history, 24)
  const far = forecastPaths(model, history, 240)
  const flows = flowSummary(model)
  const net = Number(latest.net), total = CLASS_ORDER.reduce((sum, key) => sum + Number(latest.assets[key]), 0)
  // Interest that has accrued but is not paid out is worth its amount and cannot be spent or moved yet (D-0030):
  // it stays in net worth and the class totals, and is left out of what is liquid and of the cash a runway rests on.
  const month = model.currentMonth
  const liquid = CLASSES.filter(c => c.liquid).reduce((sum, c) => sum + Number(latest.assets[c.key]), 0)
    - classAccrued(model, month, CLASSES.filter(c => c.liquid).map(c => c.key))
  const cash = Number(latest.assets.cash) - classAccrued(model, month, ['cash'])
  const target = near?.assumptions.target ?? 0
  const reached = far ? independence(far.paths.base, far.assumptions.inflation, target) : null
  const ratio = (a: number, b: number) => b === 0 ? 0 : a / b
  return {
    classes: CLASSES, history,
    forecast: near?.paths.base.map(forecastMonth) ?? [],
    downside: near?.paths.low.map(row => amount(row.net)) ?? [],
    upside: near?.paths.high.map(row => amount(row.net)) ?? [],
    milestones: milestones(model), tags: spendingTags(model, true),
    sources: liveSources(sourceInfos(model, at)), updatedAt: isoWithOffset(at, model.policy.timezone),
    kpis: {
      net: latest.net, yearChange: ratio(net - Number(yearAgo.net), Number(yearAgo.net)),
      liquid: amount(liquid), liquidShare: ratio(liquid, total), accrued: amount(classAccrued(model, month)),
      monthLabel: MONTH[latest.month - 1]!,
      monthChange: amount(net - Number(previous.net)), monthChangeRate: ratio(net - Number(previous.net), Number(previous.net)),
      runwayMonths: flows.spending.isZero() ? 0 : cash / flows.spending.toNumber(), cash: amount(cash),
      independence: ratio(net, target), independenceYear: reached ? Number(reached.month.slice(0, 4)) : null,
    },
  }
}

/* ── Accounts ─────────────────────────────────────────────────────────── */
/** Every account has its own page at `/accounts/<slug>`; the class pages are `/assets/<group id>` (D-0025). */
export const accountHref = (info: AccountInfo) => '/accounts/' + info.row.slug
export const classHref = (cls: ClassKey) => '/assets/' + GROUPS[cls].id

/**
 * The account behind the old short links `/accounts/broker` and `/accounts/company`: the ISK
 * (else the largest brokerage account), and the company with the most revenue in its latest year.
 */
export function primaryAccount(model: Model, cls: 'broker' | 'company'): AccountInfo | undefined {
  const candidates = model.accounts.filter(a => a.cls === cls)
  if (cls === 'broker') {
    return candidates.find(a => a.row.type === 'isk')
      ?? [...candidates].sort((a, b) => (accountWorth(model, model.currentMonth, b.row.id) ?? 0) - (accountWorth(model, model.currentMonth, a.row.id) ?? 0))[0]
  }
  const revenue = (info: AccountInfo) => {
    const entity = companyEntityOf(model, info)
    const lines = model.rows.companyStatementLine.filter(l => l.companyEntityId === entity?.id && l.section === 'revenue')
    const year = lines.map(l => l.periodMonth.slice(0, 4)).sort().at(-1)
    return lines.filter(l => l.periodMonth.startsWith(year ?? '')).reduce((sum, l) => sum + Number(l.amount), 0)
  }
  return [...candidates].sort((a, b) => revenue(b) - revenue(a))[0]
}

/** The company entity whose shares a company account holds (`account.company_entity_id`); none when unlinked. */
export function companyEntityOf(model: Model, info: AccountInfo) {
  const id = info.row.companyEntityId
  return id ? model.rows.entity.find(e => e.id === id && e.kind === 'company') : undefined
}

/** Native-currency figure for an account row: one instrument's quantity, else its largest foreign currency. */
function nativeOf(model: Model, info: AccountInfo): AccountRow['native'] {
  const valued = model.accountValuation(model.currentMonth, info.row.id)
  if (!valued || valued.value === null) return undefined
  const positions = valued.components.filter(c => c.kind === 'position' && c.included)
  const instruments = [...new Set(positions.map(c => c.key))]
  if (positions.length && instruments.length === 1) {
    const instrument = model.data.instruments?.find(i => 'position:' + i.id === instruments[0])
    const quantity = positions.reduce((sum, c) => sum + Number(c.quantity ?? 0), 0)
    return instrument ? { currency: instrument.unit, amount: amount(quantity, 8) } : undefined
  }
  const foreign = valued.native.filter(n => n.currency !== model.policy.baseCurrency && n.fxRate)
    .sort((a, b) => Number(b.baseValue) - Number(a.baseValue))[0]
  if (!foreign) return undefined
  return { currency: foreign.currency, amount: amount(Number(valued.value) / Number(foreign.fxRate), 2) }
}

export function accounts(model: Model): AccountsResponse {
  const sources = sourceInfos(model, now())
  const trail = model.months.slice(-12)
  const latest = model.currentMonth
  const groups: AccountGroup[] = []
  for (const cls of [...CLASS_ORDER, 'loan'] as ClassKey[]) {
    const members = model.accounts.filter(a => a.cls === cls)
    if (!members.length) continue
    const rows = members.map((info): AccountRow => {
      const source = sources.find(s => s.accounts.includes(info))!
      const native = nativeOf(model, info)
      const accrued = accountAccrued(model, latest, info.row.id)
      return {
        name: info.short, institution: info.institution.name, href: accountHref(info),
        source: source.name, freshness: source.state, age: source.age, ...(native ? { native } : {}),
        ...(accrued ? { accrued: amount(accrued) } : {}),
        ...(isClosed(model, info) ? { closed: info.row.closedOn!.slice(0, 7) } : {}),
        history: trail.map(month => {
          const worth = accountWorth(model, month, info.row.id)
          return worth === null ? null : amount(worth)
        }),
      }
    })
    const total = members.reduce((sum, info) => sum + (accountWorth(model, latest, info.row.id) ?? 0), 0)
      + (cls === 'cash' ? Number(amount(model.valuation(latest).totals.inTransit)) : 0)
    groups.push({ id: GROUPS[cls].id, asset: cls, label: GROUPS[cls].label, total: amount(total), accounts: rows })
  }
  const gross = groups.filter(g => g.asset !== 'loan').reduce((sum, g) => sum + Number(g.total), 0)
  return { total: amount(gross), historyLabel: `${monthLabel(trail[0]!)}–${monthLabel(trail.at(-1)!)}`, groups }
}

/* ── Data ─────────────────────────────────────────────────────────────── */
export function data(model: Model): DataResponse {
  const at = now()
  const sources = sourceInfos(model, at)
  // A month closed from historical evidence counts as backfilled for every account in it.
  const backfilled = (month: string) => {
    const close = model.closes.get(month)
    return close?.state === 'backfill' || /backfill/i.test(close?.reason ?? '')
  }
  const coverage = (info: AccountInfo): CoverageState[] => model.months.map((month) => {
    const valued = model.accountValuation(month, info.row.id)
    // Before the account opened and after it closed it is not part of the month: nothing to fill in (plan §5.1).
    if (valued?.state === 'preOpening' || valued?.state === 'closed') return 'idle'
    if (month === model.currentMonth) return 'open'
    const close = model.closes.get(month)
    // A month that is not closed yet: does the account have a value for it?
    if (!close) return accountWorth(model, month, info.row.id) === null ? 'unknown' : valued?.flags.incomplete ? 'incomplete' : 'open'
    const settled: CoverageState = backfilled(month) ? 'backfill' : 'closed'
    if (valued?.state === 'unknown') return 'unknown'
    if (valued?.flags.incomplete) return 'incomplete'
    const gap = close?.gaps.find(g => gapAccount(model, month, g) === info)
    if (gap && close && (close.state === 'unknown' || close.state === 'incomplete')) return close.state
    return settled
  })
  // The month to close next: the first finished month after the latest close (the last finished month when
  // nothing is closed yet). The open month is never offered here.
  const latest = closedMonths(model).at(-1) ?? null
  const finished = model.months.filter(month => month < model.currentMonth)
  const next = (latest ? finished.find(month => month > latest) : finished.at(-1)) ?? null
  const target = next ?? model.currentMonth
  // Accounts not yet open, or closed by then, are not waited for.
  const due = model.accounts.filter(info => !['preOpening', 'closed'].includes(model.accountValuation(target, info.row.id)?.state ?? ''))
  const missing = due.filter(info => accountWorth(model, target, info.row.id) === null).map(info => info.row.id)
  return {
    sources: liveSources(sources), updatedAt: isoWithOffset(at, model.policy.timezone),
    months: model.months.map(splitMonth),
    close: {
      month: next, latest, waiting: finished.filter(month => !model.closes.has(month)).length,
      valued: due.length - missing.length, total: due.length, missing,
    },
    accounts: model.accounts.map(info => ({
      id: info.row.id, slug: info.row.slug, name: info.row.name, short: info.short, source: sources.find(s => s.accounts.includes(info))!.name, asset: info.cls,
      value: amount(accountWorth(model, model.currentMonth, info.row.id) ?? 0),
      ...(isClosed(model, info) ? { closed: info.row.closedOn!.slice(0, 7) } : {}), coverage: coverage(info),
    })),
  }
}

export const meta = (model: Model): MetaResponse => ({ demo: demoMode(), currency: model.policy.baseCurrency, timezone: model.policy.timezone })

/* ── Cash flow ────────────────────────────────────────────────────────── */
export function cashflow(model: Model): CashflowResponse {
  const flows = flowSummary(model)
  const months = flows.months.slice(-24)
  const window = flows.window
  const names = new Map(model.accounts.map(a => [a.row.id, a.row.name]))
  const named = (ids: string[]) => ids.map(id => names.get(id) ?? id).sort((a, b) => a.localeCompare(b))
  // Accounts without a complete statement in some month of the window, most often missing first.
  const gaps = new Map<string, number>()
  for (const m of window) for (const id of m.partial || m.spending === null ? m.coverage.missing : []) gaps.set(id, (gaps.get(id) ?? 0) + 1)
  const gapNames = [...gaps].sort((a, b) => b[1] - a[1] || (names.get(a[0]) ?? a[0]).localeCompare(names.get(b[0]) ?? b[0]))
    .map(([id]) => names.get(id) ?? id)
  const known = window.length - flows.unknown
  const spendingBasis = !window.length ? '—'
    : !flows.partial && !flows.unknown ? `${window.length} complete months`
      : [`${known - flows.partial} complete · ${flows.partial} partial${flows.unknown ? ` · ${flows.unknown} unknown` : ''}`,
        `No complete statement: ${gapNames.slice(0, 3).join(', ')}${gapNames.length > 3 ? ` +${gapNames.length - 3}` : ''}`].join('\n')
  return {
    history: months.map(m => ({
      ...splitMonth(m.month), state: m.spending === null ? 'incomplete' : m.closed ? 'closed' : 'open',
      income: amount(m.income), spending: m.spending === null ? null : amount(m.spending),
      ...(m.partial ? { partial: { covered: m.coverage.required.length - m.coverage.missing.length, accounts: m.coverage.required.length,
        missing: named(m.coverage.missing) } } : {}),
      salary: amount(m.salary),
      other: amount(m.other), ...(m.otherLabel ? { otherLabel: m.otherLabel } : {}), amortization: amount(m.amortization),
    })),
    period: [window[0] ? monthLabel(window[0].month) : '', window.at(-1) ? monthLabel(window.at(-1)!.month) : ''],
    open: flows.open, partial: flows.partial,
    averages: { income: amount(flows.income, 2), spending: amount(flows.spending, 2), saved: amount(flows.saved, 2), rate: flows.rate },
    categories: flows.categories.map(c => ({ label: c.label, monthly: amount(c.monthly, 2) })),
    tags: spendingTags(model, false),
    ...ownRuleLists(model, new Set(window.map(m => m.month))),
    basis: [
      { label: 'Window', value: flows.open ? `${window.length} months · ${flows.open} not closed yet` : `${window.length} closed months` },
      { label: 'Spending', value: spendingBasis },
      { label: 'Income', value: 'Own-company salary, bonus, refund' },
      { label: 'Excluded', value: 'Own transfers, dividends,\ncontribution repayments' },
    ],
  }
}

/**
 * The unclassified imported spending of the window by text, and the own rules with how many of the window's movements
 * each decides (D-0033). Only imported rows: a rule never changes a movement set by hand.
 */
function ownRuleLists(model: Model, months: Set<string>): Pick<CashflowResponse, 'unclassified' | 'rules'> {
  const cash = new Set(model.accounts.filter(a => a.cls === 'cash').map(a => a.row.id))
  const engine = new Map(model.movements.map(m => [m.id, m]))
  // The policy and rates cash flow converts with, so the totals add up to its Unclassified figure.
  const policy = normalizePolicy(model.reportingPolicy)
  const groups = new Map<string, { text: string, count: number, total: InstanceType<typeof Num>, last: string }>()
  const matched = new Map<string, number>()
  for (const m of model.movementRows.values()) {
    if (!months.has(m.effectiveDate.slice(0, 7)) || m.classification !== 'import') continue
    if (m.ownRuleId) matched.set(m.ownRuleId, (matched.get(m.ownRuleId) ?? 0) + 1)
    if (!cash.has(m.accountId) || m.flowType !== 'spending' || m.category !== 'unclassified') continue
    const pattern = textPattern(m.description)
    const fx = movementFx(engine.get(m.id)!, model.data.fxRates ?? [], policy, Infinity)
    if (!pattern || !fx) continue
    const group = groups.get(pattern) ?? { text: m.description, count: 0, total: new Num(0), last: '' }
    group.count += 1
    group.total = group.total.minus(new Num(m.amount).times(fx.rate))
    if (m.effectiveDate >= group.last) Object.assign(group, { last: m.effectiveDate, text: m.description })
    groups.set(pattern, group)
  }
  const unclassified = [...groups].sort((a, b) => b[1].count - a[1].count || b[1].total.comparedTo(a[1].total) || a[0].localeCompare(b[0]))
    .slice(0, 15).map(([pattern, g]): UnclassifiedText => ({ text: g.text, pattern, count: g.count, total: amount(g.total), last: g.last.slice(0, 10) }))
  const rules = [...model.rows.rule].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .filter(r => r.flowType === 'spending' || (OWN_RULE_FLOWS as readonly string[]).includes(r.flowType))
    .map((r): OwnRule => ({
      id: r.id, match: r.matchers.map(x => x.pattern).join(', '),
      category: r.flowType === 'spending' ? r.category : null, flow: r.flowType === 'spending' ? null : r.flowType as OwnRule['flow'],
      enabled: r.enabled, matched: matched.get(r.id) ?? 0,
    }))
  return { unclassified, rules }
}

/* ── Planning ─────────────────────────────────────────────────────────── */
/**
 * The projection starts from the latest close when every finished month is closed. Otherwise (nothing closed
 * yet, or months waiting to be closed) it starts from the month in progress as it stands now, marked provisional.
 * Without a stored plan the built-in assumptions are used. Null only for an instance without accounts.
 */
export function planning(model: Model): PlanningResponse | null {
  if (!model.accounts.length) return null
  const flows = flowSummary(model)
  const closed = closedMonths(model)
  const latest = closed.at(-1)
  const settled = latest !== undefined && !model.months.some(month => month > latest && month < model.currentMonth)
  const openingMonth = settled ? latest : model.currentMonth
  const stored = loadAssumptions(model)
  // The built-in plan saves in proportion to what is liquid today, so accrued interest is left out of the cash it
  // counts (D-0030). The projection itself starts from the whole of net worth, accrued interest included.
  const opening = wealthMonth(model, openingMonth).assets
  const assumptions = stored ?? defaultAssumptions(flows.spending.toNumber(),
    { ...opening, cash: Number(opening.cash) - classAccrued(model, openingMonth, ['cash']) })
  const index = model.months.indexOf(openingMonth)
  const indexOf = (month: string) => index + (Number(month.slice(0, 4)) - Number(openingMonth.slice(0, 4))) * 12
    + Number(month.slice(5, 7)) - Number(openingMonth.slice(5, 7))
  const part = assumptions.scenarios.part
  const partPercent = part ? `${Math.round(part.factor * 100)}% pay` : 'Part time'
  const window = flows.window
  return {
    classes: CLASSES,
    opening: { ...wealthMonth(model, openingMonth), index },
    defaults: {
      income: amount(flows.income, 2), spending: amount(flows.spending, 2), inflation: assumptions.inflation, salary: assumptions.inflation,
      cash: assumptions.ret.cash ?? 0, broker: assumptions.ret.broker ?? 0, p2p: assumptions.ret.p2p ?? 0, crypto: assumptions.ret.crypto ?? 0,
      company: assumptions.ret.company ?? 0, physical: (1 - assumptions.physDep) ** 12 - 1,
    },
    salaryShare: flows.salaryShare,
    target: amount(assumptions.target), retained: amount(assumptions.retained), dividend: amount(assumptions.dividend),
    amortization: amount(flows.amortization), allocation: assumptions.alloc, downsideSpending: assumptions.scenarios.low.spendUp,
    baseReturns: assumptions.ret,
    scenarioReturns: { low: assumptions.scenarios.low.ret, high: assumptions.scenarios.high.ret },
    partTime: part
      ? { index: indexOf(part.month), factor: part.factor, label: partPercent, caption: `${partPercent} from ${part.month.slice(0, 4)}` }
      : { index: Number.MAX_SAFE_INTEGER, factor: 1, label: partPercent, caption: partPercent },
    events: assumptions.events.map(e => ({ index: indexOf(e.month), cash: amount(e.cash), physical: amount(e.physical) })),
    horizonYear: Number(openingMonth.slice(0, 4)) + 14,
    builtIn: !stored, flowOpen: flows.open,
    flowPeriod: [window[0] ? monthLabel(window[0].month) : '', window.at(-1) ? monthLabel(window.at(-1)!.month) : ''],
  }
}
