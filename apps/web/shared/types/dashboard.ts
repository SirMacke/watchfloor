/**
 * API contract between the Nuxt UI and the server routes in `server/api`.
 *
 * Rules (plan §4):
 * - Money crosses the boundary as base-10 decimal strings (`Amount`) in the
 *   instance's reporting currency unless a `currency` field says otherwise.
 *   The UI converts to numbers only to draw and format; it never does money
 *   arithmetic that is stored or sent back.
 * - Months are 1-based (`month: 1` is January). Month keys are `YYYY-MM`.
 * - Rates and shares are plain numbers (0.123 = 12.3%).
 * - Timestamps are ISO 8601 strings with an offset.
 */
export type Amount = `${number}`
export type AssetClass = 'cash' | 'broker' | 'company' | 'p2p' | 'physical' | 'crypto'
/** `plan` marks projected months. `unknown` = no evidence; `incomplete` = a price or FX rate is missing. */
export type MonthState = 'open' | 'closed' | 'backfill' | 'unknown' | 'incomplete' | 'plan'
export type Freshness = 'ok' | 'stale' | 'action' | 'manual'

export interface Period {
  year: number
  month: number
  state: MonthState
  revised?: boolean
}

export interface AssetClassInfo {
  key: AssetClass
  /** Short label for legends and tooltips. */
  label: string
  name: string
  liquid: boolean
}

export interface MetaResponse {
  /** True while the instance serves synthetic demo data. */
  demo: boolean
  currency: string
  timezone: string
}

/* ── Overview ─────────────────────────────────────────────────────────── */

export interface WealthMonth extends Period {
  assets: Record<AssetClass, Amount>
  debt: Amount
  net: Amount
  gap?: { asset: AssetClass; source: string; reason: string }
}

export interface Source {
  name: string
  detail: string
  state: Freshness
  label: string
  age: string
  method: string
  action?: string
  reason?: string
  value: Amount
}

export interface SpendingTag {
  id: string
  label: string
  category: string
  entries: { month: string; label: string; amount: Amount; planned?: boolean }[]
}

export interface Milestone {
  month: string
  label: string
  planned?: boolean
  /** Spending tag whose first purchase this flag marks. */
  tagId?: string
}

export interface OverviewKpis {
  net: Amount
  yearChange: number
  liquid: Amount
  liquidShare: number
  monthLabel: string
  monthChange: Amount
  monthChangeRate: number
  /** Cash divided by trailing average monthly spending. */
  runwayMonths: number
  cash: Amount
  independence: number
  independenceYear: number | null
}

export interface OverviewResponse {
  classes: AssetClassInfo[]
  history: WealthMonth[]
  forecast: WealthMonth[]
  /** Net worth per forecast month in the named downside and upside scenarios. */
  downside: Amount[]
  upside: Amount[]
  milestones: Milestone[]
  tags: SpendingTag[]
  kpis: OverviewKpis
  sources: Source[]
  updatedAt: string
}

/* ── Accounts list ────────────────────────────────────────────────────── */

export interface AccountRow {
  name: string
  institution: string
  /** Link to the detail page, when one exists. */
  href?: string
  source: string
  freshness: Freshness
  age: string
  native?: { currency: string; amount: Amount }
  /** Month the account was closed (`YYYY-MM`). A closed account holds nothing and is never stale. */
  closed?: string
  /** Month-end values, oldest first. `null` = no value for that month. */
  history: (Amount | null)[]
}

export interface AccountGroup {
  id: string
  asset: AssetClass | 'loan'
  label: string
  total: Amount
  accounts: AccountRow[]
}

export interface AccountsResponse {
  /** Gross assets. Shares are relative to this. */
  total: Amount
  historyLabel: string
  groups: AccountGroup[]
}

/* ── Account detail ───────────────────────────────────────────────────── */

export interface DetailStatus {
  tone: 'ok' | 'stale' | 'action' | null
  label: string
  snapshot?: string
  consent?: { label: string; expires: string; daysLeft: number }
}

interface DetailBase {
  id: string
  title: string
  /** Parent group on the Accounts list. */
  group: { label: string; anchor: string }
  status: DetailStatus
  value: Amount
}

export interface SeriesMonth extends Period {
  values: Amount[]
}
export interface SeriesKey {
  label: string
  /** CSS colour or custom property reference. */
  color: string
}

export interface BrokerDetail extends DetailBase {
  kind: 'broker'
  yearChange: number
  history: (Period & { value: Amount; deposits: Amount })[]
  holdings: {
    name: string
    kind?: string
    units: Amount | null
    price: Amount | null
    currency?: string
    value: Amount
    share: number
    change: number | null
  }[]
  /** Schablon tax estimate; null when the account type has no such rule (a plain brokerage account). */
  tax: {
    /** "ISK tax" or "KF tax". */
    label: string
    year: number
    estimate: Amount
    quarters: { label: string; opening: Amount; deposits: Amount }[]
    base: Amount
    allowance: Amount
    schablonRate: number
    taxRate: number
  } | null
  /** Account id for the entry screens (`/entry/value?account=…`). */
  accountId: string
  flows: { date: string; type: string; detail: string; amount: Amount }[]
}

export interface CryptoDetail extends DetailBase {
  kind: 'crypto'
  unrealised: Amount
  series: SeriesKey[]
  history: SeriesMonth[]
  holdings: {
    symbol: string
    name: string
    units: Amount
    price: Amount
    value: Amount
    share: number
    averageCost: Amount
    unrealised: Amount
    locations: { name: string; units: Amount; value: Amount; share: number }[]
  }[]
  locations: { name: string; channel: string; value: Amount; icon: 'exchange' | 'btc' | 'evm'; freshness: Freshness; age: string }[]
  movementsPeriod: string
  movements: { date: string; type: string; route: string; quantity: string }[]
}

export interface P2PDetail extends DetailBase {
  kind: 'p2p'
  liquid: Amount
  overdue: Amount
  fx: { pair: string; rate: Amount }
  interestPeriod: string
  interestTotal: Amount
  interest: SeriesMonth[]
  balances: { label: string; sek: Amount; eur: Amount; total: Amount; isTotal?: boolean }[]
  maturity: { label: string; value: Amount }[]
  states: { label: string; value: Amount; tone: 'performing' | 'late' | 'default' }[]
  recovered: Amount
  claim: string
  recovery: { date: string; event: string; amount: Amount; signed?: boolean; tone: 'default' | 'recovered' | 'written-off' }[]
}

export interface PhysicalDetail extends DetailBase {
  kind: 'physical'
  cost: Amount
  history: (Period & { value: Amount; cost: Amount; events: { type: string; amount: Amount; signed?: boolean }[] })[]
  register: {
    name: string
    qty: number
    share: number
    bought: string
    cost: Amount
    method: string
    /** True when the valuation links to the comps table. */
    evidence?: boolean
    value: Amount
  }[]
  events: {
    date: string
    type: string
    item: string
    amount: Amount
    signed?: boolean
    tone?: 'credit' | 'loss'
    gain?: Amount
    carrying?: Amount
  }[]
  comps: { label: string; rows: { date: string; platform: string; price: Amount }[]; median: Amount }
}

export interface BankDetail extends DetailBase {
  kind: 'bank'
  interestYtd: Amount
  heldAt: string
  pockets: { currency: string; native: Amount; fx: Amount; sek: Amount; color: string }[]
  history: SeriesMonth[]
  movementsPeriod: string
  movements: { date: string; name: string; type: string; currency: string; native: Amount; sek: Amount; transfer?: boolean }[]
}

export interface BridgeStep {
  label: string
  amount: Amount
  total?: boolean
}
export interface StatementRow {
  label: string
  values: Amount[]
  total?: boolean
  children?: StatementRow[]
}
export interface CompanyDetail extends DetailBase {
  kind: 'company'
  year: number
  resultYtd: Amount
  ownership: number
  netShare: number
  bridge: Record<'year' | 'life', BridgeStep[]>
  /** One entry per closed month of `year`, matching `columns`. */
  results: { label: string; revenue: Amount; costs: Amount; result: Amount }[]
  columns: string[]
  statements: Record<'balance' | 'profit', StatementRow[]>
}

export type AccountDetail = BrokerDetail | CryptoDetail | P2PDetail | PhysicalDetail | BankDetail | CompanyDetail

/* ── Cash flow ────────────────────────────────────────────────────────── */

export interface FlowMonth extends Period {
  income: Amount
  /** `null` when the month's spending feed is incomplete. Never shown as low spending. */
  spending: Amount | null
  salary: Amount
  other: Amount
  otherLabel?: string
  amortization: Amount
}

export interface CashflowResponse {
  /** Closed months, oldest first. The last twelve are the averaging window. */
  history: FlowMonth[]
  period: [string, string]
  averages: { income: Amount; spending: Amount; saved: Amount; rate: number }
  categories: { label: string; monthly: Amount }[]
  tags: SpendingTag[]
  basis: { label: string; value: string }[]
}

/* ── Planning ─────────────────────────────────────────────────────────── */

export type PlanningInputs = Record<AssetClass | 'income' | 'spending' | 'inflation' | 'salary', number>
export interface PlanningResponse {
  classes: AssetClassInfo[]
  /** The closed month the projection starts from. `index` counts months from the first close. */
  opening: WealthMonth & { index: number }
  defaults: Omit<PlanningInputs, 'income' | 'spending'> & { income: Amount; spending: Amount }
  /** Share of income that is salary and so scales with working hours. */
  salaryShare: number
  target: Amount
  retained: Amount
  dividend: Amount
  amortization: Amount
  allocation: Partial<Record<AssetClass, number>>
  downsideSpending: number
  /** Annual returns in the named scenarios and the baseline they replace. */
  baseReturns: Partial<Record<AssetClass, number>>
  scenarioReturns: Record<'low' | 'high', Partial<Record<AssetClass, number>>>
  partTime: { index: number; factor: number; label: string; caption: string }
  events: { index: number; cash: Amount; physical: Amount }[]
  horizonYear: number
  flowPeriod: [string, string]
}

/* ── Data ─────────────────────────────────────────────────────────────── */

export type CoverageState = 'closed' | 'backfill' | 'unknown' | 'incomplete' | 'open'
export interface DataResponse {
  sources: Source[]
  /** Calendar months with tracked history, oldest first. The last one is the open month. */
  months: { year: number; month: number }[]
  accounts: {
    /** Account id, for links to the entry screens. */
    id: string
    name: string
    short: string
    source: string
    asset: AssetClass | 'loan'
    value: Amount
    /** One state per entry of `months`. */
    coverage: CoverageState[]
  }[]
  close: {
    /** The oldest finished month that is not closed yet (`YYYY-MM`); null when every finished month is closed. */
    month: string | null
    /** The latest closed month, if any. */
    latest: string | null
    /** Accounts with a value for `month` (for the open month when `month` is null), out of the `total` open that month. */
    valued: number
    total: number
    /** Ids of the accounts still without a value for that month. */
    missing: string[]
  }
  updatedAt: string
}
