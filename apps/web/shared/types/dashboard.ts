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
  /** Cash, brokerage and crypto, less interest that has accrued but is not paid out yet (`accrued`). */
  liquid: Amount
  liquidShare: number
  /**
   * The part of assets that is accrued and not yet paid out (D-0030): counted in `net` and the class totals,
   * left out of `liquid`, `cash` and the runway. "0" when there is none.
   */
  accrued: Amount
  monthLabel: string
  monthChange: Amount
  monthChangeRate: number
  /** `cash` divided by trailing average monthly spending. */
  runwayMonths: number
  /** Cash that can be withdrawn: the cash class less its accrued interest. */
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
  /** The part of the latest value that is accrued interest not yet paid out (D-0030). Absent when there is none. */
  accrued?: Amount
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
  /** The account's id, or the class id on a class page. */
  id: string
  /**
   * Where the page lives: `/accounts/<slug>` or `/assets/<class>`. A request by an older address (an account id,
   * a slug from before a rename, `/accounts/<class>`) gets the same detail, and the page redirects here.
   */
  path: string
  title: string
  /** The account's class: its group on the Accounts list and its class page (`/assets/<anchor>`). */
  group: { label: string; anchor: string }
  status: DetailStatus
  value: Amount
  /** Set on the page of one account: its id, for the write API. */
  accountId?: string
  /** Set on the page of one account: its slug, for links (`/accounts/<slug>`, `/entry/value?account=<slug>`). */
  slug?: string
}

export interface SeriesMonth extends Period {
  values: Amount[]
  /**
   * Bank histories: the part of the month's total that is accrued interest not yet paid out
   * (D-0030). It is inside `values`. Absent when there is none.
   */
  accrued?: Amount
}
export interface SeriesKey {
  label: string
  /** CSS colour or custom property reference. */
  color: string
  /** The page behind the series, when it has one: an account (`/accounts/<slug>`), or the class page for "Other accounts". */
  href?: string
  /**
   * A remainder, not a holding: what an account's value exceeds its holdings and known cash by (D-0037). Drawn as
   * an outline in `color` with a faint fill, in the chart and in its key.
   */
  hollow?: true
}

/**
 * One row of an account's money in and out: a deposit, a withdrawal, interest or dividends. Trades, corporate
 * actions and fees are not money in or out and are never listed, nor is a movement with a zero amount.
 */
export interface MoneyFlow {
  /** `YYYY-MM-DD`. */
  date: string
  type: string
  /** The other party, or "n payments" for the payouts of one day folded into one row. */
  detail: string
  /** In the reporting currency, at the rate of the movement's own day, with up to two decimals. */
  amount: Amount
}

export interface BrokerDetail extends DetailBase {
  kind: 'broker'
  /** Change of the value over twelve months; null when the account held nothing a year ago. */
  yearChange: number | null
  /**
   * The history split by holding, bottom of the stack first: the largest holdings, "Other" for the rest, "Cash"
   * where a cash balance is on record, the remainder that the holdings at their prices do not explain ("Price
   * change and cash", or "Price change" beside a cash balance; `hollow`), and "Total only" for a month without
   * recorded holdings. One series ("Value") when none were ever recorded.
   */
  series: SeriesKey[]
  /** `values` matches `series` and adds up to `value`. */
  history: (Period & { value: Amount; deposits: Amount; values: Amount[] })[]
  holdings: {
    name: string
    /** The colour of the holding's series in the history; none when the history is not split. */
    color?: string
    kind?: string
    units: Amount | null
    price: Amount | null
    currency?: string
    /** The day of the price used (`YYYY-MM-DD`). */
    priced?: string
    value: Amount
    share: number
    change: number | null
    /**
     * Set on the last rows when they are not holdings. `cash`: money in the account, from a cash balance on record.
     * `unexplained`: the account's value minus the holdings at their prices and any known cash, named for what
     * it holds: "Price change and cash", or "Price change" when the cash is on record (D-0037). The page lists
     * it under the holdings, above the total.
     */
    rest?: 'cash' | 'unexplained'
  }[]
  /**
   * The prices behind the holdings: the earliest and latest day among them, and whether all of them are the
   * price of the holding's last trade in an imported file (no market price since). None without priced holdings.
   */
  pricing?: { from: string; to: string; lastTrade: boolean }
  /** Schablon tax estimate; null when the account type has no such rule (a plain brokerage account). */
  tax: {
    /** "ISK tax" or "KF tax". */
    label: string
    year: number
    /** Currency of every figure of the estimate: the tax's own (SEK), which is then also the base currency. */
    currency: string
    estimate: Amount
    quarters: { label: string; opening: Amount; deposits: Amount }[]
    base: Amount
    allowance: Amount
    schablonRate: number
    taxRate: number
  } | null
  accountId: string
  /**
   * The last twelve months as one line of arithmetic: `opening` (the value twelve months ago, or 0 when the account
   * is younger) plus what was paid in, less what was taken out, plus `growth` is the value now. `growth` is null
   * when the account has no movement on record at all: then nothing says how much of the change was paid in.
   * Null when the account held nothing in those months.
   */
  year: { opening: Amount; paidIn: Amount; takenOut: Amount; growth: Amount | null } | null
  /** The latest deposits, withdrawals, dividends and other money movements, newest first. */
  flows: MoneyFlow[]
  /** Deposits, withdrawals and payouts on record with a zero amount: not listed in `flows`. */
  flowsOmitted: number
}

export interface CryptoDetail extends DetailBase {
  kind: 'crypto'
  /** Value above cost; null when no purchase is on record, so the cost is unknown and not zero. */
  unrealised: Amount | null
  /** As on a broker page: the largest coins, "Other", "Cash" (money on an exchange) and "Total only". */
  series: SeriesKey[]
  history: SeriesMonth[]
  holdings: {
    symbol: string
    name: string
    /** The colour of the coin's series in the history. */
    color: string
    units: Amount
    price: Amount
    value: Amount
    share: number
    /** Null, like `unrealised`, when no purchase is on record. */
    averageCost: Amount | null
    unrealised: Amount | null
    locations: { name: string; units: Amount; value: Amount; share: number }[]
  }[]
  locations: { name: string; channel: string; value: Amount; icon: 'exchange' | 'btc' | 'evm'; freshness: Freshness; age: string }[]
  movementsPeriod: string
  movements: { date: string; type: string; route: string; quantity: string }[]
}

/**
 * A P2P account. Every one has a value history, the interest of the last twelve months and its money in and
 * out. The loan book (`book`) and the recovery of a defaulted claim are there only when the data is: an account
 * followed by its value alone has neither, and its page shows no table of zeros (D-0037).
 */
export interface P2PDetail extends DetailBase {
  kind: 'p2p'
  /** Month-end values, from the first month the account held anything. */
  history: (Period & { value: Amount })[]
  /** The day of the latest value on record (`YYYY-MM-DD`); null when there is none. */
  valuedAt: string | null
  interestPeriod: string
  interestTotal: Amount
  /** The last twelve months; empty when none of them has any interest. */
  interest: SeriesMonth[]
  /** Paid in and taken out over those twelve months (transfers, also between own accounts). */
  moved: { paidIn: Amount; takenOut: Amount }
  /** The latest money movements, newest first; none with a zero amount. */
  flows: MoneyFlow[]
  flowsPeriod: string
  /** From the latest loan-book statement; null when no statement is on record. */
  book: {
    liquid: Amount
    /** Late and impaired principal; null when no statement says what is late or impaired. */
    overdue: Amount | null
    /** The reporting currency: the unit of `total` and of every other figure on the page. */
    base: string
    /**
     * The currencies the book holds something in, the reporting currency first, then by code: the columns of
     * `balances`. A currency whose statement is all zeros is left out.
     */
    currencies: string[]
    /** The rate of each other currency in `currencies`, as the totals use it. */
    fx: { pair: string; rate: Amount }[]
    /**
     * Uninvested cash, principal, the impairment when there is one, and the book value: `amounts` per currency of
     * `currencies`, each in its own currency, and `total` in the reporting currency.
     */
    balances: { label: string; amounts: Amount[]; total: Amount; isTotal?: boolean }[]
    /** Empty when the statement gives no maturity bands. */
    maturity: { label: string; value: Amount }[]
    /** Empty when no statement says what is late or impaired (a book built from a platform's export, D-0035). */
    states: { label: string; value: Amount; tone: 'performing' | 'late' | 'default' }[]
  } | null
  /** A defaulted claim and what came back of it; null when no such event is on record. */
  recovery: {
    recovered: Amount
    claim: string
    steps: { date: string; event: string; amount: Amount; signed?: boolean; tone: 'default' | 'recovered' | 'written-off' }[]
  } | null
}

export interface PhysicalDetail extends DetailBase {
  kind: 'physical'
  /**
   * Currency of the register: `cost`, the history's `cost`, the register rows, the events and the comps are in the
   * currency the items were bought in, never converted. Only `value` and the history's `value` are in the base
   * currency. A register with items in several currencies names them all ("EUR + SEK"); its sums are then mixed.
   */
  registerCurrency: string
  cost: Amount
  history: (Period & { value: Amount; cost: Amount; events: { type: string; amount: Amount; currency: string; signed?: boolean }[] })[]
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
    currency: string
    signed?: boolean
    tone?: 'credit' | 'loss'
    gain?: Amount
    carrying?: Amount
  }[]
  /** Resale listings behind a valuation by comparison; null when no item is valued that way. */
  comps: { label: string; rows: { date: string; platform: string; price: Amount }[]; median: Amount } | null
}

export interface BankDetail extends DetailBase {
  kind: 'bank'
  /** A loan: `value` and the history are what is owed, as positive figures. */
  liability?: true
  /**
   * Interest that has accrued but is not paid out yet (D-0030). `value` includes `amount`; `available` is the rest,
   * which can be withdrawn. `paidOn` is when the bank is expected to pay it out: the next 31 December. Absent
   * when nothing is accrued.
   */
  accrued?: { amount: Amount; available: Amount; paidOn: string }
  interestYtd: Amount
  heldAt: string
  /** The value twelve months ago (what was owed, for a loan); null when the account had no value then. */
  yearAgo: Amount | null
  /**
   * Money in and out per month over the last twelve months, oldest first, in the reporting currency: every
   * movement on record, own transfers included. Empty when none is on record in those months, and for a loan.
   */
  moved: { year: number; month: number; paidIn: Amount; takenOut: Amount }[]
  /**
   * The months the account's statements list completely (`coverage_interval`): from the first day covered to the
   * last, with the count of whole months in between that no complete statement covers. Absent when none is on
   * record, and on a page of several accounts.
   */
  statements?: { from: string; to: string; missing: number }
  /** Currencies held now. A currency the account can hold but holds nothing of is left out. */
  pockets: { currency: string; native: Amount; fx: Amount; sek: Amount; color: string }[]
  /** One series per currency that held something in any month of `history`. */
  series: SeriesKey[]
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
  /**
   * Currency of the books. `resultYtd`, `bridge`, `results` and `statements` are as booked, never converted; only
   * `value` (the owned share of book equity) is in the base currency.
   */
  currency: string
  resultYtd: Amount
  ownership: number
  netShare: number
  bridge: Record<'year' | 'life', BridgeStep[]>
  /** One entry per closed month of `year`, matching `columns`. */
  results: { label: string; revenue: Amount; costs: Amount; result: Amount }[]
  columns: string[]
  statements: Record<'balance' | 'profit', StatementRow[]>
}

export interface ClassAccount {
  id: string
  /** Name without the institution, unless two accounts of the class share it. */
  name: string
  institution: string
  /** `/accounts/<slug>`. */
  href: string
  value: Amount
  /** The part of `value` that is accrued interest not yet paid out (D-0030). Absent when there is none. */
  accrued?: Amount
  /** Share of the class total; 0 when the class holds nothing. */
  share: number
  /** Value twelve months ago; null when it had none then. */
  yearAgo: Amount | null
  freshness: Freshness
  age: string
  /** Month the account was closed (`YYYY-MM`). */
  closed?: string
  /** Colour of the account's series in the history chart; none when it never held anything. */
  color?: string
}

/** A class page: the sum of its accounts, their history side by side and the list of them. */
export interface ClassDetail extends DetailBase {
  kind: 'class'
  asset: AssetClass | 'loan'
  /** Class value twelve months ago; null when the history is shorter. */
  yearAgo: Amount | null
  /** The part of `value` that is accrued interest not yet paid out (D-0030). Absent when there is none. */
  accrued?: Amount
  /** One series per account, largest first (bottom of the stack); the smallest are summed as "Other accounts". */
  series: SeriesKey[]
  /** From the first month the class held anything. */
  history: SeriesMonth[]
  accounts: ClassAccount[]
  /** Cash: what is held per currency, when there is more than one. */
  currencies?: BankDetail['pockets']
  /** Crypto: what is held per coin. */
  coins?: { symbol: string; name: string; units: Amount; value: Amount; share: number; color: string }[]
}

/**
 * A class's month-ends split by account, for the Overview's drill-down (`/api/assets/<class>/history`). The
 * series are those of the class page (same order, colours and "Other accounts"); the months are those of the
 * Overview's history, and each month's values add up to the class's value there.
 */
export interface ClassHistory {
  asset: AssetClass
  /** `/assets/<class>`. */
  path: string
  /**
   * One series per account, largest first (bottom of the stack), each with the address of its page. A last one
   * without an address, "Not split by account", is there when some month's value is not explained by the
   * accounts on record (a close published without them, or cash on its way between accounts).
   */
  series: SeriesKey[]
  history: SeriesMonth[]
}

export type AccountDetail = BrokerDetail | CryptoDetail | P2PDetail | PhysicalDetail | BankDetail | CompanyDetail | ClassDetail

/* ── Cash flow ────────────────────────────────────────────────────────── */

export interface FlowMonth extends Period {
  income: Amount
  /** `null` when no cash account open in the month has a complete statement for it. Never shown as low spending. */
  spending: Amount | null
  /**
   * Set when `spending` is partial (D-0027): `covered` of the `accounts` cash accounts open in the month have a
   * complete statement for it; `missing` names the others. The figure is what their imported rows add up to.
   */
  partial?: { covered: number; accounts: number; missing: string[] }
  salary: Amount
  other: Amount
  otherLabel?: string
  amortization: Amount
}

export interface CashflowResponse {
  /**
   * Finished months, oldest first: closed ones and, after the last close (or before the first), months that are
   * not closed yet (`state: 'open'`, provisional). The last twelve are the averaging window.
   */
  history: FlowMonth[]
  /** Months of the averaging window that are not closed yet: the averages can still change. */
  open: number
  /** Months of the averaging window whose spending is partial; the averages include them. */
  partial: number
  period: [string, string]
  averages: { income: Amount; spending: Amount; saved: Amount; rate: number }
  categories: { label: string; monthly: Amount }[]
  tags: SpendingTag[]
  basis: { label: string; value: string }[]
  /**
   * Imported spending no rule categorises, in the averaging window, grouped by text: the most frequent first (at most
   * 15). `pattern` is the text as a rule would match it, numbers as `*`; a rule made from it categorises the group.
   */
  unclassified: UnclassifiedText[]
  /** The instance's own categorisation rules, tried before the built-in ones (D-0033), in the order they are tried. */
  rules: OwnRule[]
}

export interface UnclassifiedText {
  /** The latest movement's text, as printed. */
  text: string
  pattern: string
  count: number
  /** Total spent, in the base currency. */
  total: Amount
  /** Date of the latest movement. */
  last: string
}

/** Flows an own rule can give instead of a spending category. */
export type OwnRuleFlow = 'transfer' | 'tax' | 'income'
export interface OwnRule {
  id: string
  /** Words matched in a movement's text (description and counterparty), folded; `*` stands for any letters or digits. */
  match: string
  /** The spending category it gives money going out, or null for a flow rule. */
  category: string | null
  flow: OwnRuleFlow | null
  enabled: boolean
  /** Imported movements of the averaging window it decides. */
  matched: number
}

/* ── Planning ─────────────────────────────────────────────────────────── */

export type PlanningInputs = Record<AssetClass | 'income' | 'spending' | 'inflation' | 'salary', number>
export interface PlanningResponse {
  classes: AssetClassInfo[]
  /**
   * The month the projection starts from: the latest close when every finished month is closed, else the month
   * in progress as it stands now (`state: 'open'`, provisional). `index` counts months from the start of history.
   */
  opening: WealthMonth & { index: number }
  /** True when no plan is stored and the built-in assumptions are used. */
  builtIn: boolean
  /** Months of the cash-flow window (income and spending defaults) that are not closed yet. */
  flowOpen: number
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

/**
 * How an account stands in a month: `closed` or `backfill` (closed from old records), `open` (it has a value and the
 * month is not closed yet), `unknown` (no value), `incomplete` (a price or rate is missing), `idle` (the account
 * was not open that month: before it was opened or after it was closed).
 */
export type CoverageState = 'closed' | 'backfill' | 'unknown' | 'incomplete' | 'open' | 'idle'
export interface DataResponse {
  sources: Source[]
  /** Calendar months with tracked history, oldest first. The last one is the open month. */
  months: { year: number; month: number }[]
  accounts: {
    id: string
    /** For links to the account and the entry screens (`/entry/value?account=<slug>`). */
    slug: string
    name: string
    short: string
    source: string
    asset: AssetClass | 'loan'
    value: Amount
    /** Month the account was closed (`YYYY-MM`), if it was. */
    closed?: string
    /** One state per entry of `months`. */
    coverage: CoverageState[]
  }[]
  close: {
    /** The oldest finished month that is not closed yet (`YYYY-MM`); null when every finished month is closed. */
    month: string | null
    /** The latest closed month, if any. */
    latest: string | null
    /** Finished months that are not closed yet (shown provisionally everywhere). */
    waiting: number
    /** Accounts with a value for `month` (for the open month when `month` is null), out of the `total` open that month. */
    valued: number
    total: number
    /** Ids of the accounts still without a value for that month. */
    missing: string[]
  }
  updatedAt: string
}
