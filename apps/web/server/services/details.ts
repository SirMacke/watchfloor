/**
 * Account detail pages (`AccountDetail`, one layout per kind). Ids:
 * - `bank`, `crypto`, `p2p`, `physical`: the class roll-up (every account of the class);
 * - `broker`, `company`: the primary account of the class (see `primaryAccount`);
 * - an account id (`acc_…`): that account alone, in its class layout.
 */
import { isoInstant } from '@watchfloor/db'
import {
  Num, addMonths, buildWaterfall, monthEndCutoff, resolveFx, valueAsset,
  type Asset, type AssetEvent, type OwnershipInterest,
} from '@watchfloor/domain'
import type {
  AccountDetail, BankDetail, BridgeStep, BrokerDetail, CompanyDetail, CryptoDetail, DetailStatus, P2PDetail, Period, PhysicalDetail,
  StatementRow,
} from '../../shared/types/dashboard'
import { MON, MONTH } from '../../shared/utils/format'
import { isoWithOffset, now } from './clock'
import { companyEntityOf, primaryAccount, wealthMonth } from './dashboard'
import {
  accountWorth, amount, monthInputs, monthTotals, num, splitMonth, type AccountInfo, type ClassKey, type Model, type Row,
} from './model'
import { sourceInfos } from './sources'

type Dec = InstanceType<typeof Num>
const GROUP: Record<ClassKey, { label: string; anchor: string }> = {
  cash: { label: 'Cash & savings', anchor: 'cash' }, broker: { label: 'Brokerage', anchor: 'brokerage' },
  company: { label: 'Companies', anchor: 'companies' }, p2p: { label: 'P2P', anchor: 'p2p' },
  physical: { label: 'Physical', anchor: 'physical' }, crypto: { label: 'Crypto', anchor: 'crypto' },
  loan: { label: 'Liabilities', anchor: 'liabilities' },
}
const ROLLUP_TITLE: Partial<Record<ClassKey, string>> = { physical: 'Equipment', crypto: 'Digital portfolio' }
const sum = (values: Iterable<number>) => [...values].reduce((total, value) => total + value, 0)
const dayMon = (date: string) => `${date.slice(8, 10)} ${MON[Number(date.slice(5, 7)) - 1]}`
const shortYear = (month: string) => `${MON[Number(month.slice(5, 7)) - 1]} ’${month.slice(2, 4)}`

export function accountDetail(model: Model, id: string): AccountDetail | null {
  const of = (cls: ClassKey) => model.accounts.filter(a => a.cls === cls)
  const nonEmpty = <T extends AccountDetail>(infos: AccountInfo[], build: (infos: AccountInfo[]) => T) => infos.length ? build(infos) : null
  switch (id) {
    case 'bank': return nonEmpty(of('cash'), infos => bank(model, infos, id))
    case 'crypto': return nonEmpty(of('crypto'), infos => crypto(model, infos, id))
    case 'p2p': return nonEmpty(of('p2p'), infos => p2p(model, infos, id))
    case 'physical': return nonEmpty(of('physical'), infos => physical(model, infos, id))
    case 'broker': { const info = primaryAccount(model, 'broker'); return info ? broker(model, info, id) : null }
    case 'company': { const info = primaryAccount(model, 'company'); return info ? company(model, info, id) : null }
  }
  const info = model.accounts.find(a => a.row.id === id)
  if (!info) return null
  switch (info.cls) {
    case 'cash': return bank(model, [info], id)
    case 'broker': return broker(model, info, id)
    case 'company': return company(model, info, id)
    case 'p2p': return p2p(model, [info], id)
    case 'physical': return physical(model, [info], id)
    case 'crypto': return crypto(model, [info], id)
    default: return null
  }
}

/* ── Shared ───────────────────────────────────────────────────────────── */
function period(model: Model, month: string): Period {
  const totals = monthTotals(model, month)
  return { ...splitMonth(month), state: totals.state, ...(totals.revised ? { revised: true } : {}) }
}

function status(model: Model, infos: AccountInfo[]): DetailStatus {
  const at = now()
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

const base = (model: Model, infos: AccountInfo[], id: string, title: string) => ({
  id, title, group: GROUP[infos[0]!.cls], status: status(model, infos),
  value: amount(worth(model, model.currentMonth, infos)),
})

/** The other leg of an own-account transfer, else the counterparty or description. */
function counterpart(model: Model, movement: Row<'movement'>) {
  if (movement.transferGroup) {
    const other = [...model.movementRows.values()].find(m => m.transferGroup === movement.transferGroup && m.id !== movement.id)
    const account = other && model.accounts.find(a => a.row.id === other.accountId)
    if (account) return account.row.name
  }
  return movement.counterparty ?? movement.description
}
const movementsIn = (model: Model, infos: AccountInfo[], month: string) => {
  const ids = new Set(infos.map(i => i.row.id))
  return [...model.movementRows.values()].filter(m => ids.has(m.accountId) && m.effectiveDate.startsWith(month))
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.id.localeCompare(b.id))
}
const fxInputs = (model: Model, month: string) => monthInputs(model.data, month, model.builtAt.getTime()).fxRates ?? []
/** The engine's as-of point for a month-end cutoff (not exported by the domain index). */
const asOfMonth = (model: Model, month: string) => ({
  effective: Date.parse(monthEndCutoff(month, model.policy.timezone)), recorded: model.builtAt.getTime(), timezone: model.policy.timezone,
})

/* ── Broker ───────────────────────────────────────────────────────────── */
/** Swedish ISK schablon tax by year (synthetic parameters for the demo instance). */
const ISK_TAX: Record<number, { allowance: number; schablonRate: number; taxRate: number }> = {
  2025: { allowance: 150_000, schablonRate: 0.0296, taxRate: 0.30 },
  2026: { allowance: 300_000, schablonRate: 0.0355, taxRate: 0.30 },
}

function broker(model: Model, info: AccountInfo, id: string): BrokerDetail {
  const months = model.months
  const current = model.currentMonth
  const value = accountWorth(model, current, info.row.id) ?? 0
  const yearAgo = accountWorth(model, addMonths(current, -12), info.row.id)
  const deposits = (month: string) => sum(movementsIn(model, [info], month).filter(m => m.flowType === 'transfer' && Number(m.amount) > 0)
    .map(m => Number(m.amount)))

  // Positions are informational on a total-mode account: the account total stays the valued figure.
  const at = asOfMonth(model, current)
  const positions = model.rows.observation.filter(o => o.accountId === info.row.id && o.scope === 'position' && o.effectiveDate <= endOf(current))
  const snapshotDate = positions.map(o => o.effectiveDate).sort().at(-1)
  const priceOn = (instrumentId: string, last: string) => (model.data.prices ?? [])
    .filter(p => p.instrumentId === instrumentId && p.effectiveDate <= last)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.recordedAt.localeCompare(b.recordedAt)).at(-1)
  const holdings: BrokerDetail['holdings'] = positions.filter(o => o.effectiveDate === snapshotDate && o.quantity).map((o) => {
    const instrument = model.rows.instrument.find(i => i.id === o.instrumentId)!
    const quote = priceOn(o.instrumentId!, endOf(current))
    const yearAgoQuote = priceOn(o.instrumentId!, endOf(addMonths(current, -12)))
    const fx = quote ? resolveFx(fxInputs(model, current), quote.currency, model.policy, at) : undefined
    const marketValue = quote && fx ? num(o.quantity).times(quote.price).times(fx.rate) : new Num(0)
    return {
      name: instrument.name, kind: instrument.kind === 'fund' ? 'Fund' : 'Stock', units: amount(o.quantity!, 4),
      price: quote ? amount(quote.price, 2) : null, ...(quote && quote.currency !== model.policy.baseCurrency ? { currency: quote.currency } : {}),
      value: amount(marketValue), share: value ? marketValue.toNumber() / value : 0,
      change: quote && yearAgoQuote ? num(quote.price).div(yearAgoQuote.price).minus(1).toNumber() : null,
    }
  }).sort((a, b) => Number(b.value) - Number(a.value))
  if (holdings.length) {
    const cash = value - sum(holdings.map(h => Number(h.value)))
    holdings.push({ name: 'Cash', units: null, price: null, value: amount(cash), share: value ? cash / value : 0, change: null })
  }

  const year = Number(current.slice(0, 4))
  const quarters = [1, 4, 7, 10].map((start, index) => {
    const first = `${year}-${String(start).padStart(2, '0')}`
    const span = [0, 1, 2].map(k => addMonths(first, k)).filter(month => month <= current)
    return { label: 'Q' + (index + 1), opening: accountWorth(model, addMonths(first, -1), info.row.id) ?? 0, deposits: sum(span.map(deposits)) }
  })
  const rules = info.row.type === 'isk' || info.row.type === 'endowment_insurance' ? ISK_TAX[year] : undefined
  const allowance = info.row.type === 'isk' ? rules?.allowance ?? 0 : 0
  const taxBase = sum(quarters.map(q => q.opening + q.deposits)) / 4
  const recent = [...movementsIn(model, [info], current), ...movementsIn(model, [info], addMonths(current, -1))].slice(0, 5)
  return {
    ...base(model, [info], id, info.row.name), kind: 'broker',
    yearChange: yearAgo ? value / yearAgo - 1 : 0,
    history: months.map(month => ({ ...period(model, month), value: amount(accountWorth(model, month, info.row.id) ?? 0), deposits: amount(deposits(month)) })),
    holdings,
    tax: {
      year, estimate: amount(rules ? Math.max(0, taxBase - allowance) * rules.schablonRate * rules.taxRate : 0),
      quarters: quarters.map(q => ({ label: q.label, opening: amount(q.opening), deposits: amount(q.deposits) })),
      base: amount(taxBase), allowance: amount(allowance), schablonRate: rules?.schablonRate ?? 0, taxRate: rules?.taxRate ?? 0,
    },
    flows: recent.map(m => ({
      date: dayMon(m.effectiveDate),
      type: m.flowType === 'transfer' ? (Number(m.amount) >= 0 ? 'Deposit' : 'Withdrawal') : m.flowType === 'dividend' ? 'Dividend' : capital(m.flowType),
      detail: counterpart(model, m), amount: amount(m.amount),
    })),
  }
}
const endOf = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
const capital = (text: string) => (text.charAt(0).toUpperCase() + text.slice(1)).replaceAll('_', ' ')

/* ── Crypto ───────────────────────────────────────────────────────────── */
const COIN_COLORS = ['var(--crypto)', 'var(--eth-coin)', '#8a8f98', '#5d6470']

function crypto(model: Model, infos: AccountInfo[], id: string): CryptoDetail {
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
  for (const month of model.months.slice(1)) {
    const moved = [...model.movementRows.values()].filter(m => ids.has(m.accountId) && m.effectiveDate.startsWith(month)
      && (m.flowType === 'transfer' || m.flowType === 'investment_reallocation'))
    const inflow = moved.filter(m => Number(m.amount) > 0).reduce((s, m) => s.plus(m.amount), new Num(0))
    const outflow = moved.filter(m => Number(m.amount) < 0).reduce((s, m) => s.minus(m.amount), new Num(0))
    const before = num(worth(model, addMonths(month, -1), infos)).plus(inflow)
    invested = invested.plus(inflow)
    if (outflow.gt(0) && before.gt(0)) invested = invested.times(new Num(1).minus(Num.min(1, outflow.div(before))))
  }
  const holdings = keys.map((key) => {
    const rows = latest.filter(c => c.key === key)
    const instrument = instrumentOf(key)!
    const units = rows.reduce((s, c) => s.plus(c.quantity ?? 0), new Num(0))
    const value = rows.reduce((s, c) => s.plus(c.baseValue ?? 0), new Num(0))
    const cost = total ? invested.times(value).div(total) : new Num(0)
    return {
      symbol: instrument.symbol, name: instrument.name, units: amount(units, 8),
      price: amount(units.isZero() ? 0 : value.div(units), 2), value: amount(value), share: total ? value.toNumber() / total : 0,
      averageCost: amount(units.isZero() ? 0 : cost.div(units), 0), unrealised: amount(value.minus(cost)),
      locations: rows.map(c => {
        const account = infos.find(i => i.row.id === c.accountId)!
        return { name: locationName(account), units: amount(c.quantity ?? 0, 8), value: amount(c.baseValue ?? 0), share: total ? Number(c.baseValue) / total : 0 }
      }),
    }
  })
  const sources = sourceInfos(model, now())
  const recent = movementsIn(model, infos, current)
  return {
    ...base(model, infos, id, infos.length > 1 ? ROLLUP_TITLE.crypto! : infos[0]!.row.name), kind: 'crypto',
    unrealised: amount(sum(holdings.map(h => Number(h.unrealised)))),
    series: keys.map((key, index) => ({ label: instrumentOf(key)?.symbol ?? key, color: COIN_COLORS[index] ?? COIN_COLORS.at(-1)! })),
    history: model.months.map(month => {
      const rows = positionsAt(month)
      return { ...period(model, month), values: keys.map(key => amount(sum(rows.filter(c => c.key === key).map(c => Number(c.baseValue))))) }
    }),
    holdings,
    locations: infos.map((info) => {
      const source = sources.find(s => s.accounts.includes(info))
      const coins = new Set(latest.filter(c => c.accountId === info.row.id).map(c => instrumentOf(c.key)?.chain))
      return {
        name: locationName(info), channel: info.row.type === 'crypto_exchange' ? 'Exchange · Spot' : 'Cold wallet · Read on-chain',
        value: amount(accountWorth(model, current, info.row.id) ?? 0),
        icon: info.row.type === 'crypto_exchange' ? 'exchange' as const : coins.has('bitcoin') && coins.size === 1 ? 'btc' as const : 'evm' as const,
        freshness: source?.state ?? 'ok', age: source?.age ?? '—',
      }
    }),
    movementsPeriod: `${MON[Number(current.slice(5, 7)) - 1]} ${current.slice(0, 4)}`,
    movements: recent.map(m => ({
      date: dayMon(m.effectiveDate), type: m.flowType === 'transfer' ? 'Transfer' : capital(m.flowType),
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

function p2p(model: Model, infos: AccountInfo[], id: string): P2PDetail {
  const ids = new Set(infos.map(i => i.row.id))
  const current = model.currentMonth
  const cutoff = endOf(current)
  const statements = model.rows.loanBookStatement.filter(s => ids.has(s.accountId) && s.effectiveDate <= cutoff)
  const date = statements.map(s => s.effectiveDate).sort().at(-1)
  const latest = statements.filter(s => s.effectiveDate === date)
  const at = asOfMonth(model, current)
  const fxOf = (currency: string) => resolveFx(fxInputs(model, current), currency, model.policy, at)?.rate ?? new Num(0)
  const inBase = (currency: string, value: string | Dec) => num(value as string).times(fxOf(currency))
  const of = (currency: string) => latest.find(s => s.currency === currency)
  const sek = of(model.policy.baseCurrency), eur = of('EUR')
  const line = (pick: (s: Row<'loanBookStatement'>) => Dec) => ({
    sek: sek ? pick(sek) : new Num(0), eur: eur ? pick(eur) : new Num(0),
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

  // Interest: each month's own change of the loan book after flows (the waterfall's income line).
  const trail = model.months.slice(-12)
  const interest = trail.map((month) => {
    const waterfall = buildWaterfall({
      opening: model.valuation(addMonths(month, -1)), closing: model.valuation(month),
      movements: model.movements.filter(m => m.effectiveDate.startsWith(month)),
      fxRates: model.data.fxRates, policy: model.reportingPolicy, flowCoverage: [...ids],
    })
    const earned = waterfall.accounts.filter(a => ids.has(a.accountId)).reduce((s, a) => s.plus(a.lines.incomeAndPriceChange), new Num(0))
    return { ...period(model, month), values: [amount(earned)] }
  })
  const events = model.rows.loanBookEvent.filter(e => ids.has(e.accountId)).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
  const claim = events.find(e => e.kind === 'default')
  const bands = sek?.maturityBands ?? {}
  return {
    ...base(model, infos, id, infos.length > 1 ? 'P2P lending' : infos[0]!.institution.name), kind: 'p2p',
    liquid: amount(rows[0]![1].total), overdue: amount(late.plus(impairment)),
    fx: { pair: `EUR/${model.policy.baseCurrency}`, rate: amount(fxOf('EUR'), 4) },
    interestPeriod: `${shortYear(trail[0]!)} – ${shortYear(trail.at(-1)!)} · ${model.policy.baseCurrency}`,
    interestTotal: amount(sum(interest.map(i => Number(i.values[0])))), interest,
    balances: [...rows, ['Book value', book] as const].map(([label, values]) => ({
      label, sek: amount(values.sek, 2), eur: amount(values.eur, 2), total: amount(values.total), ...(label === 'Book value' ? { isTotal: true } : {}),
    })),
    maturity: Object.entries(bands).sort(([a], [b]) => bandOrder(a) - bandOrder(b)).map(([key, value]) => ({ label: BANDS[key] ?? key, value: amount(value) })),
    states: [
      { label: 'Performing', value: amount(performing), tone: 'performing' },
      { label: 'Late', value: amount(late), tone: 'late' },
      { label: 'Default', value: amount(impairment), tone: 'default' },
    ],
    recovered: amount(sum(events.filter(e => e.kind === 'recovery').map(e => Number(e.amount)))),
    claim: claim ? `Claim ${claim.claimRef.replace(/^claim-/, '')} · ${claim.unit}` : '',
    recovery: events.filter(e => !claim || e.claimRef === claim.claimRef).map(e => e.kind === 'default'
      ? { date: e.effectiveDate.slice(0, 7), event: 'Default', amount: amount(e.amount), tone: 'default' as const }
      : e.kind === 'recovery'
        ? { date: e.effectiveDate.slice(0, 7), event: 'Recovered · cash', amount: amount(e.amount), signed: true, tone: 'recovered' as const }
        : { date: e.effectiveDate.slice(0, 7), event: 'Unrecovered · written off', amount: amount(e.amount), tone: 'written-off' as const }),
  }
}

/* ── Physical ─────────────────────────────────────────────────────────── */
const METHOD: Record<string, string> = { straight_line: 'Straight-line', comps: 'Comps', manual: 'Manual', declining_balance: 'Declining balance' }

/** Register rows → engine asset and events. Valuation events hold whole-lot amounts; the engine takes unit values. */
function registerInputs(model: Model, infos: AccountInfo[]) {
  const ids = new Set(infos.map(i => i.row.id))
  const rows = model.rows.asset.filter(a => ids.has(a.accountId))
  const holder = new Map(infos.map(i => [i.row.id, i.row.holderEntityId]))
  const assets: (Asset & { row: Row<'asset'> })[] = rows.map((row) => {
    const rule = (row.depreciationRule ?? {}) as Record<string, unknown>
    return {
      row, id: row.id, holderId: holder.get(row.accountId)!, name: row.name, currency: row.unit, accountId: row.accountId,
      ...(rule.method === 'straight_line' && Number(rule.months) > 0 ? { depreciation: { method: 'straightLine' as const, usefulLifeMonths: Number(rule.months) } } : {}),
    }
  })
  const events: AssetEvent[] = []
  for (const asset of assets) {
    const rule = (asset.row.depreciationRule ?? {}) as Record<string, unknown>
    const own = model.rows.assetEvent.filter(e => e.assetId === asset.id).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id))
    let held = new Num(0)
    let claim: string | undefined
    for (const e of own) {
      const common = { id: e.id, assetId: e.assetId, effectiveDate: e.effectiveDate, recordedAt: `${e.effectiveDate}T00:00:00Z` }
      if (e.kind === 'buy') { held = held.plus(e.quantity ?? asset.row.quantity); events.push({ ...common, kind: 'buy', quantity: e.quantity ?? asset.row.quantity, cost: e.amount ?? asset.row.cost }) }
      else if (e.kind === 'valuation' && e.amount && held.gt(0)) events.push({ ...common, kind: 'valuation', unitValue: num(e.amount).div(held).toFixed() })
      else if (e.kind === 'comps' && e.amount) events.push({ ...common, kind: 'comps', unitValues: [num(e.amount).times(Number(rule.unitsPerRig ?? 1)).toFixed()] })
      else if (e.kind === 'sale') { held = held.minus(e.quantity ?? held); events.push({ ...common, kind: 'disposal', ...(e.quantity ? { quantity: e.quantity } : {}), netProceeds: e.amount ?? '0' }) }
      else if (e.kind === 'write_off') { held = held.minus(e.quantity ?? held); events.push({ ...common, kind: 'writeOff', ...(e.quantity ? { quantity: e.quantity } : {}) }) }
      else if (e.kind === 'insurance_claim' && e.amount) { claim = e.id; events.push({ ...common, kind: 'insuranceClaim', amount: e.amount }) }
      else if (e.kind === 'insurance_payout' && e.amount && claim) events.push({ ...common, kind: 'settlement', claimId: claim, amount: e.amount, final: true })
    }
  }
  const interests: OwnershipInterest[] = model.rows.ownershipInterest.filter(o => o.assetId && rows.some(a => a.id === o.assetId)).map(o => ({
    id: o.id, ownerId: o.holderEntityId, target: { kind: 'asset', id: o.assetId! }, share: o.share, effectiveFrom: o.effectiveFrom,
    ...(o.effectiveTo ? { effectiveTo: o.effectiveTo } : {}),
  }))
  return { assets, events, interests, owners: [...new Set(infos.map(i => i.row.holderEntityId))] }
}

function physical(model: Model, infos: AccountInfo[], id: string): PhysicalDetail {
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
  const eventRows: PhysicalDetail['events'] = []
  for (const asset of assets) {
    const share = shareOf(asset.id)
    for (const e of model.rows.assetEvent.filter(row => row.assetId === asset.id && row.effectiveDate.slice(0, 7) >= first)) {
      const owned = (value: string | null) => num(value).times(share).toNumber()
      if (e.kind === 'buy') {
        const qty = Number(e.quantity ?? asset.row.quantity)
        eventRows.push({ date: e.effectiveDate, type: 'Bought', item: qty > 1 ? `${asset.name}s ×${qty}` : asset.name, amount: amount(owned(e.amount)) })
      } else if (e.kind === 'sale') {
        eventRows.push({ date: e.effectiveDate, type: 'Sold', item: asset.name, amount: amount(owned(e.amount)),
          gain: amount(owned(e.amount) - owned(e.carryingAmount)), carrying: amount(owned(e.carryingAmount)) })
      } else if (e.kind === 'write_off') {
        const cause = e.evidence?.split(',')[0]?.trim()
        eventRows.push({ date: e.effectiveDate, type: 'Write-off', item: cause ? `${asset.name} · ${cause}` : asset.name,
          amount: amount(-owned(e.carryingAmount)), signed: true, tone: 'loss' })
      } else if (e.kind === 'insurance_claim') {
        eventRows.push({ date: e.effectiveDate, type: 'Claimed', item: 'Insurance', amount: amount(owned(e.amount)) })
      } else if (e.kind === 'insurance_payout') {
        eventRows.push({ date: e.effectiveDate, type: 'Settled', item: 'Insurance', amount: amount(owned(e.amount)), signed: true, tone: 'credit' })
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
    ...base(model, infos, id, infos.length > 1 ? ROLLUP_TITLE.physical! : infos[0]!.row.name), kind: 'physical',
    cost: amount(sum(register.map(({ valued }) => num(valued.acquisitionBasis).times(valued.ownershipShare).toNumber()))),
    history: model.months.map(month => ({
      ...period(model, month),
      value: amount(classRollup ? monthTotals(model, month).assets.physical : worth(model, month, infos)),
      cost: amount(costAt(month)),
      events: eventRows.filter(e => e.date.startsWith(month)).map(({ type, amount: figure, signed }) => ({ type, amount: figure, ...(signed ? { signed } : {}) })),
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
    comps: {
      label: compsAsset ? `${compsAsset.name.replace(/ rig$/i, '')} · ${model.policy.baseCurrency}/${per ?? 'unit'}` : '',
      median: amount(median),
      rows: compsRows.map(e => ({ date: e.effectiveDate, platform: e.evidence?.split(' listing')[0] ?? '', price: amount(e.amount ?? 0) })),
    },
  }
}

/* ── Bank ─────────────────────────────────────────────────────────────── */
const POCKET_COLORS = ['var(--cash)', '#608d80', '#a8bfb7', '#7f9d94', '#c4d3ce']
const MOVEMENT_TYPE: Record<string, string> = {
  spending: 'Card', transfer: 'Transfer', interest: 'Interest', income: 'Income', refund: 'Credit', tax: 'Tax', dividend: 'Dividend',
  debt_principal: 'Loan', investment_reallocation: 'Investment', fee: 'Fee',
}

function bank(model: Model, infos: AccountInfo[], id: string): BankDetail {
  const ids = new Set(infos.map(i => i.row.id))
  const current = model.currentMonth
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
  const latest = nativesAt(current)
  const baseCurrency = model.policy.baseCurrency
  const currencies = [...latest.keys()].sort((a, b) => (a === baseCurrency ? -1 : b === baseCurrency ? 1 : latest.get(b)!.base.comparedTo(latest.get(a)!.base)))
  const pockets = currencies.map((currency, index) => {
    const entry = latest.get(currency)!
    return { currency, native: amount(entry.amount, 2), fx: amount(entry.fx ?? 1, 4), sek: amount(entry.base), color: POCKET_COLORS[index] ?? POCKET_COLORS.at(-1)! }
  })
  // Pockets are rounded separately; the base pocket carries the residual so they add up to the value.
  const value = worth(model, current, infos)
  if (pockets.length) pockets[0]!.sek = amount(value - sum(pockets.slice(1).map(p => Number(p.sek))))
  const year = current.slice(0, 4)
  const interest = [...model.movementRows.values()].filter(m => ids.has(m.accountId) && m.flowType === 'interest' && m.effectiveDate.startsWith(year))
  const heldAt = model.rows.observation.filter(o => ids.has(o.accountId)).map(o => o.effectiveDate).sort().at(-1) ?? endOf(current)
  const at = asOfMonth(model, current)
  const fxOf = (currency: string) => resolveFx(fxInputs(model, current), currency, model.policy, at)?.rate ?? new Num(0)
  const title = new Set(infos.map(i => i.institution.name)).size === 1 ? infos[0]!.institution.name : GROUP.cash.label
  return {
    ...base(model, infos, id, infos.length > 1 ? title : infos[0]!.row.name), kind: 'bank',
    interestYtd: amount(sum(interest.map(m => Number(m.amount)))), heldAt,
    pockets,
    history: model.months.map(month => {
      const natives = nativesAt(month)
      return { ...period(model, month), values: currencies.map(currency => amount(natives.get(currency)?.base ?? 0)) }
    }),
    movementsPeriod: MONTH[Number(current.slice(5, 7)) - 1]!,
    movements: movementsIn(model, infos, current).slice(0, 6).map(m => ({
      date: m.effectiveDate, name: m.flowType === 'transfer' ? counterpart(model, m) : m.counterparty ?? m.description,
      type: MOVEMENT_TYPE[m.flowType] ?? capital(m.flowType), currency: m.unit, native: amount(m.amount, 2),
      sek: amount(num(m.amount).times(m.unit === baseCurrency ? 1 : fxOf(m.unit))), ...(m.flowType === 'transfer' ? { transfer: true } : {}),
    })),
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
const EQUITY_SECTIONS: [string, string][] = [
  ['shareCapital', 'Share capital'], ['shareholderContributions', 'Contributions'], ['retainedEarnings', 'Retained earnings'],
  ['currentYearResult', 'Result YTD'],
]
const LIABILITY_SECTIONS = ['untaxedReserves', 'provisions', 'longTermLiabilities', 'currentLiabilities']
const COST_SECTIONS: [string, string][] = [
  ['materials', 'Materials'], ['otherExternal', 'External costs'], ['personnel', 'Personnel'], ['depreciation', 'Depreciation'],
  ['financial', 'Financial items'], ['appropriations', 'Appropriations'], ['tax', 'Tax'],
]
const PROFIT_SECTIONS = new Set(['revenue', ...COST_SECTIONS.map(([key]) => key)])

function company(model: Model, info: AccountInfo, id: string): CompanyDetail {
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
  const retained = section(latest, 'retainedEarnings')
  const equityChildren = EQUITY_SECTIONS.filter(([key]) => present(key)).map(([key, label]) => ({
    label: key === 'retainedEarnings' && retained < 0 ? 'Prior losses' : label, values: values(month => section(month, key)),
  }))
  const costRows = COST_SECTIONS.filter(([key]) => present(key)).map(([key, label]) => ({ label, values: values(month => section(month, key)) }))
  const hasFinancial = present('financial')
  const value = accountWorth(model, model.currentMonth, info.row.id) ?? 0
  const closing = equityAt(latest)
  const openingMonth = months.filter(m => m < `${year}-01`).at(-1) ?? columns[0] ?? latest
  const opening = equityAt(openingMonth)
  const paidIn = section(latest, 'shareholderContributions') + section(latest, 'shareCapital')
    - section(openingMonth, 'shareholderContributions') - section(openingMonth, 'shareCapital')
  const ytd = section(latest, 'currentYearResult')
  const resultYear = openingMonth < `${year}-01` ? ytd : ytd - section(openingMonth, 'currentYearResult')
  const dividends = opening + paidIn + resultYear - closing
  const ownership = Number(model.rows.ownershipInterest.find(o => o.entityId === entity?.id && o.holderEntityId === info.row.holderEntityId)?.share ?? 1)
  const net = Number(wealthMonth(model, model.currentMonth).net)
  const complete = at(latest).every(l => l.complete)
  const importRef = at(latest).find(l => l.importRef)?.importRef
  const imported = model.rows.importFile.find(f => f.id === importRef)?.createdAt
  const closingStep: BridgeStep = { label: 'Closing', amount: amount(closing), total: true }
  return {
    ...base(model, [info], id, info.row.name), kind: 'company',
    status: {
      tone: complete ? 'ok' : 'stale', label: complete ? 'Closed' : 'Preliminary',
      ...(imported ? { snapshot: isoWithOffset(new Date(isoInstant(imported)), model.policy.timezone) } : {}),
    },
    year, resultYtd: amount(ytd), ownership, netShare: net ? value / net : 0,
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
