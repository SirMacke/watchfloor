import type {
  AccountGroup, AccountsResponse, Amount, AssetClass, AssetClassInfo, CashflowResponse, CoverageState,
  DataResponse, MetaResponse, Milestone, OverviewResponse, Period, PlanningResponse, Source, SpendingTag,
  WealthMonth,
} from '../../shared/types/dashboard'
import { MON, MONTH } from '../../shared/utils/format'
import { ACCOUNTS, AMORT, ASSUME, CASES, CLASSES, DATA, FI_TARGET, KONSULT_EQUITY, LATEST,
  MILESTONES, PREV, REFERENCE, SOURCES, T12, YEAR_AGO, fiMonth, project, type DemoMonth } from './persona'

export const SNAPSHOT = '2026-11-27T14:32:00+01:00'
export const amount = (n: number): Amount => String(n) as Amount
export const quote = (currency: string) => Number(REFERENCE.find(([label]) =>
  label === currency + '/SEK')?.[1].replaceAll(' ', '') ?? 1)
export const period = (d: Pick<DemoMonth, 'y' | 'm' | 'state'> & { revised?: boolean }): Period =>
  ({ year: d.y, month: d.m + 1, state: d.state, revised: d.revised || undefined })
export const monthKey = (d: Pick<DemoMonth, 'y' | 'm'>) => `${d.y}-${String(d.m + 1).padStart(2, '0')}`

const LABELS: Record<AssetClass, string> = {
  cash: 'Cash', broker: 'Brokerage', company: 'Companies', p2p: 'P2P', physical: 'Physical', crypto: 'Crypto',
}
export const classes: AssetClassInfo[] = CLASSES.map(({ key, name, liquid }) => ({ key, label: LABELS[key], name, liquid }))
export const meta: MetaResponse = { demo: true, currency: 'SEK', timezone: 'Europe/Stockholm' }

const wealth = (d: Pick<DemoMonth, 'y' | 'm' | 'state' | 'v' | 'loan' | 'net'> &
  Partial<Pick<DemoMonth, 'gap' | 'revised'>>): WealthMonth => ({
  ...period(d),
  assets: Object.fromEntries(CLASSES.map(({ key }) => [key, amount(d.v[key])])) as WealthMonth['assets'],
  debt: amount(d.loan), net: amount(d.net),
  gap: d.gap ? { asset: d.gap.key, source: d.gap.who, reason: d.gap.why } : undefined,
})

const methods: Record<string, string> = {
  'Demo Bank': 'PSD2', 'Demo Broker': 'API', 'Social trading': 'Import', 'Demo Exchange': 'API',
  'Cold wallets': 'API', 'Demo P2P': 'Import', 'Company books': 'API', 'FX & prices': 'API',
  'Physical assets': 'Manual', 'Student loan': 'Import',
}
export const sources: Source[] = SOURCES.map(s => ({
  name: s.name, detail: s.sub, state: s.st, label: s.lab, age: s.age, method: methods[s.name]!,
  action: s.btn, reason: s.why, value: amount(s.val(LATEST.v)),
}))

// One definition of tagged purchases, shared by Overview and Cash flow.
export const tags: SpendingTag[] = [
  { id: 'motorcycle', label: 'Motorcycle', category: 'Transport', entries: [
    { month: '2026-05', label: 'Licence', amount: amount(23800) },
    { month: '2026-06', label: 'Helmet & gear', amount: amount(12400) },
    { month: '2026-09', label: 'Protective gear', amount: amount(5900) },
    { month: '2027-05', label: 'Motorcycle', amount: amount(-ASSUME.events[0]!.cash), planned: true },
  ] },
  { id: 'holiday', label: 'Holiday 2025', category: 'Leisure', entries: [
    { month: '2025-04', label: 'Flights', amount: amount(8400) },
    { month: '2025-07', label: 'Accommodation', amount: amount(14700) },
    { month: '2025-08', label: 'Local spending', amount: amount(9800) },
  ] },
]

const forecast = project(24)
const monthAt = (i: number) => monthKey(i < DATA.length ? DATA[i]! : forecast[i - DATA.length]!)
// The licence flag sits on the tag's first purchase, so the flag and the cost agree.
const milestones: Milestone[] = MILESTONES.map(event => event.label === 'Motorcycle licence'
  ? { month: tags[0]!.entries[0]!.month, label: event.label, tagId: tags[0]!.id }
  : { month: monthAt(event.i), label: event.label, planned: event.planned })

const liquid = CLASSES.filter(c => c.liquid).reduce((sum, c) => sum + LATEST.v[c.key], 0)
export const overview: OverviewResponse = {
  classes,
  history: DATA.map(wealth), forecast: forecast.map(wealth),
  downside: project(24, 'low').map(d => amount(d.net)), upside: project(24, 'high').map(d => amount(d.net)),
  milestones, tags, sources, updatedAt: SNAPSHOT,
  kpis: {
    net: amount(LATEST.net),
    yearChange: (LATEST.net - YEAR_AGO.net) / YEAR_AGO.net,
    liquid: amount(liquid), liquidShare: liquid / LATEST.total,
    monthLabel: MONTH[LATEST.m]!,
    monthChange: amount(LATEST.net - PREV.net), monthChangeRate: (LATEST.net - PREV.net) / PREV.net,
    runwayMonths: LATEST.v.cash / T12.spend, cash: amount(LATEST.v.cash),
    independence: LATEST.net / FI_TARGET, independenceYear: fiMonth(project(240))?.y ?? null,
  },
}

type RegisterRow = [name: string, institution: string, href?: string, currency?: string, source?: string]
const registry: [AssetClass | 'loan', string, string, RegisterRow[]][] = [
  ['cash', 'cash', 'Cash & savings', [
    ['Spending', 'Demo Bank', '/accounts/bank#pockets-title'],
    ['Savings', 'Demo Bank', '/accounts/bank#pockets-title'],
    ['EUR buffer', 'Demo Bank', '/accounts/bank#pockets-title', 'EUR'],
  ]],
  ['broker', 'brokerage', 'Brokerage', [
    ['ISK', 'Demo Broker', '/accounts/broker'], ['KF', 'Demo Broker'], ['USD portfolio', 'Social trading', undefined, 'USD'],
  ]],
  ['company', 'companies', 'Companies', [['Exempel Holding AB', 'Company books'], ['Demo Konsult AB', 'Company books', '/accounts/company']]],
  ['p2p', 'p2p', 'P2P', [['Loan book', 'Demo P2P', '/accounts/p2p']]],
  ['physical', 'physical', 'Physical', ACCOUNTS.physical.map(([name]) => [name, 'Physical assets', '/accounts/physical#register-title'])],
  ['crypto', 'crypto', 'Crypto', [
    ['Spot & staking', 'Demo Exchange', '/accounts/crypto#locations-heading'],
    ['Cold wallet · BTC', 'Cold wallets', '/accounts/crypto#locations-heading', 'BTC'],
    ['Cold wallet · ETH', 'Cold wallets', '/accounts/crypto#locations-heading', 'ETH'],
  ]],
  ['loan', 'liabilities', 'Liabilities', [['Student loan', 'Demo Lender', undefined, undefined, 'Student loan']]],
]

function balances(key: AssetClass | 'loan', month: DemoMonth) {
  if (key === 'loan') return [-month.loan]
  const total = month.v[key]
  const values: (number | null)[] = ACCOUNTS[key].map(([, now, close]) => Math.round(total * (month === LATEST ? now : close)))
  let remainder = values.length - 1
  if (key === 'broker') {
    values[0] = month.isk.value
    remainder = 1
    if (month.gap?.key === 'broker') values[2] = null
  }
  if (key === 'company' && month === LATEST) {
    values[1] = KONSULT_EQUITY
    remainder = 0
  }
  values[remainder] = (values[remainder] ?? 0) + total - values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  return values
}

const trail = DATA.slice(-12)
const groups: AccountGroup[] = registry.map(([asset, id, label, rows]) => {
  const histories = trail.map(d => balances(asset, d))
  return {
    id, asset, label, total: amount(asset === 'loan' ? -LATEST.loan : LATEST.v[asset]),
    accounts: rows.map(([name, institution, href, currency, source = institution], index) => {
      const origin = sources.find(s => s.name === source)!
      return {
        name, institution, href, source, freshness: origin.state, age: origin.age,
        native: currency ? { currency, amount: amount(histories.at(-1)![index]! / quote(currency)) } : undefined,
        history: histories.map(row => row[index] == null ? null : amount(row[index])),
      }
    }),
  }
})
export const accounts: AccountsResponse = {
  total: amount(LATEST.total), groups,
  historyLabel: `${MON[trail[0]!.m]} ${trail[0]!.y}–${MON[LATEST.m]} ${LATEST.y}`,
}

function coverage(fullName: string): CoverageState[] {
  return DATA.map((d) => {
    if (d === LATEST) return 'open'
    if (d.gap?.who === fullName) return d.state as CoverageState
    return d.i <= 18 ? 'backfill' : 'closed'
  })
}
export const data: DataResponse = {
  months: DATA.map(d => ({ year: d.y, month: d.m + 1 })), updatedAt: SNAPSHOT, sources,
  accounts: groups.flatMap(group => group.accounts.map((row, index) => {
    const name = group.asset === 'loan' ? 'Student loan' : ACCOUNTS[group.asset][index]![0]
    return {
      name, source: row.source, asset: group.asset, value: row.history.at(-1)!, coverage: coverage(name),
      short: name.replace(/^Demo Bank · |^Demo Broker · /, '').replace('Cold wallet · ', 'Wallet · '),
    }
  })),
}

const closed = DATA.slice(PREV.i - 11, PREV.i + 1)
const tagCost = (d: DemoMonth, tag: SpendingTag) =>
  Number(tag.entries.find(entry => !entry.planned && entry.month === monthKey(d))?.amount ?? 0)
const weights = [
  ['Housing', .4], ['Groceries', .19], ['Leisure', .16], ['Transport', .09], ['Other', .12], ['Health', .04],
] as const
const categories = weights.map(([label, weight]) => ({
  label, monthly: closed.reduce((sum, d) => {
    const allocated = tags.reduce((n, tag) => n + tagCost(d, tag), 0)
    const matched = tags.filter(tag => tag.category === label).reduce((n, tag) => n + tagCost(d, tag), 0)
    return sum + (d.flow!.spend - allocated) * weight + matched
  }, 0) / closed.length,
})).sort((a, b) => b.monthly - a.monthly)
export const cashflow: CashflowResponse = {
  period: [T12.from, T12.to],
  averages: { income: amount(T12.income), spending: amount(T12.spend), saved: amount(T12.saved), rate: T12.rate },
  categories: categories.map(c => ({ label: c.label, monthly: amount(c.monthly) })),
  tags: tags.map(tag => ({ ...tag, entries: tag.entries.filter(entry => !entry.planned) })),
  // February 2025 lacks the card feed: its spending is unknown, not low.
  history: DATA.slice(PREV.i - 23, PREV.i + 1).map(d => ({
    ...period(d), state: d.i === 38 ? 'incomplete' : 'closed', income: amount(d.flow!.income),
    spending: d.i === 38 ? null : amount(d.flow!.spend), salary: amount(d.flow!.salary),
    other: amount(d.flow!.other), otherLabel: d.flow!.other ? (d.m === 5 ? 'Tax refund' : 'Bonus') : undefined,
    amortization: amount(d.flow!.amort),
  })),
  basis: [
    { label: 'Window', value: '12 closed months' },
    { label: 'Income', value: 'Own-company salary, bonus, refund' },
    { label: 'Excluded', value: 'Own transfers, dividends,\ncontribution repayments' },
  ],
}
export const planning: PlanningResponse = {
  classes,
  opening: { ...wealth(PREV), index: PREV.i },
  defaults: { income: amount(T12.income), spending: amount(T12.spend), inflation: ASSUME.inflation,
    salary: ASSUME.inflation, ...ASSUME.ret, company: 0, physical: (1 - ASSUME.physDep) ** 12 - 1 },
  salaryShare: closed.reduce((sum, d) => sum + d.flow!.salary, 0) / (12 * T12.income),
  target: amount(FI_TARGET), retained: amount(ASSUME.retained), dividend: amount(ASSUME.dividend),
  amortization: amount(AMORT), allocation: ASSUME.alloc, downsideSpending: CASES.low.spendUp ?? 0,
  baseReturns: ASSUME.ret,
  scenarioReturns: { low: CASES.low.ret, high: CASES.high.ret },
  partTime: { index: CASES.part.incomeFrom!.i, factor: CASES.part.incomeFrom!.factor,
    label: '80% pay', caption: '80% pay from 2028' },
  events: ASSUME.events.map(event => ({ index: event.i, cash: amount(event.cash), physical: amount(event.physical) })),
  horizonYear: 2040, flowPeriod: [T12.from, T12.to],
}
