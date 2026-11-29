/** A finite decimal number encoded as a string, e.g. "1234.50". Money and quantities cross the API boundary this way. */
export type DecimalString = string
/** ISO 4217 code or a token symbol. */
export type Currency = string
/** YYYY-MM-DD (a calendar day in the reporting timezone), or an ISO timestamp with an explicit offset. */
export type EffectiveDate = string
/** An ISO timestamp with an explicit offset, e.g. 2026-02-05T08:00:00Z. */
export type Instant = string
/** YYYY-MM. */
export type Month = string

export const assetClasses = ['cash', 'brokerage', 'companies', 'p2p', 'physical', 'crypto'] as const
export type AssetClass = typeof assetClasses[number]
export type AccountType = AssetClass | 'liability'
export type ValuationMode = 'total' | 'components'
/** 1 = immediately spendable … 5 = physical assets pending a buyer (research/2026-11-26-planning-domain.md §2). */
export type LiquidityTier = 1 | 2 | 3 | 4 | 5
export type SourceKind = 'manualOverride' | 'statement' | 'api' | 'psd2' | 'import' | 'reconstructed' | 'derived'
/** Ordered best first. A nested array is one tier of equal rank. */
export type SourcePrecedence = readonly (SourceKind | readonly SourceKind[])[]

export interface Person {
  id: string
  name: string
}

export type Entity = { id: string; name: string } & (
  | { kind: 'person'; personId: string }
  | { kind: 'company'; currency?: Currency }
)

export interface OwnershipInterest {
  id: string
  ownerId: string
  target: { kind: 'entity' | 'account' | 'asset'; id: string }
  /** Fraction in [0, 1]. */
  share: DecimalString
  effectiveFrom: EffectiveDate
  /** Exclusive: the interest ends at the start of this date. */
  effectiveTo?: EffectiveDate
}

export interface Account {
  id: string
  /** Legal holder entity (a person, or a company for a company-held account). */
  holderId: string
  type: AccountType
  name?: string
  institutionId?: string
  reportingGroup?: string
  tags?: readonly string[]
  liquidityTier: LiquidityTier
  /** Effective-dated; the latest entry on or before the cutoff applies. Defaults to total. */
  valuationModes?: readonly { effectiveFrom: EffectiveDate; mode: ValuationMode }[]
  lifecycle?: readonly { effectiveDate: EffectiveDate; kind: 'opened' | 'closed' }[]
  /** Overrides the policy default for the account type. */
  freshnessLimitDays?: number
  sourcePrecedence?: SourcePrecedence
  /** Set on a `companies` account that holds the shares of this company entity (equity mode). */
  companyEntityId?: string
  maturityDate?: EffectiveDate
}

export interface Pocket {
  id: string
  accountId: string
  currency: Currency
}

export interface Instrument {
  id: string
  name: string
  kind: 'security' | 'fund' | 'token' | 'claim'
  /** Quantity unit, e.g. "share" or "BTC". */
  unit: string
  quoteCurrency?: Currency
  chain?: string
}

interface DatedInput {
  id: string
  effectiveDate: EffectiveDate
  recordedAt: Instant
}

export interface SourceEvidence {
  sourceKind: SourceKind
  sourceRef?: string
  fingerprint?: string
  importRunId?: string
  parserVersion?: string
  confidence?: 'high' | 'medium' | 'low' | 'estimated'
  overrideReason?: string
}

export type ObservationScope =
  | { scope: 'account'; accountId: string }
  | { scope: 'pocket'; accountId: string; pocketId: string }
  | { scope: 'position'; accountId: string; instrumentId: string; positionId?: string }

/**
 * A dated value (plan §5.1). `unit` is the currency for an amount and the instrument unit for a quantity.
 * Liability accounts record outstanding amounts as positive numbers.
 */
export type Observation = DatedInput & SourceEvidence & ObservationScope & {
  unit: string
  snapshotSetId?: string
  /** True when the snapshot set lists every component of the account; missing components are retired. */
  complete?: boolean
} & (
  | {
    status: 'value'; amount: DecimalString; quantity?: undefined
    /**
     * The part of `amount` that has accrued and is not yet paid out (interest a savings account credits once a
     * year, D-0030). It is counted in the value; it is not withdrawable until credited.
     */
    accrued?: DecimalString
  }
  | { status: 'value'; quantity: DecimalString; amount?: undefined; accrued?: undefined }
  | { status: 'zero' | 'closed'; amount?: undefined; quantity?: undefined; accrued?: undefined }
)

/** Optional envelope for a complete components snapshot, needed for an empty set (everything sold). */
export interface SnapshotSet extends DatedInput, SourceEvidence {
  accountId: string
  complete: true
}

export type FlowType =
  | 'income' | 'spending' | 'transfer' | 'investmentReallocation' | 'debtPrincipal'
  | 'interest' | 'fee' | 'tax' | 'dividend' | 'refund' | 'contributionRepayment' | 'revaluation'

export const spendingCategories = [
  'housing', 'groceries', 'transport', 'health', 'leisure', 'restaurants', 'subscriptions', 'shopping', 'utilities', 'travel', 'fees',
  'other', 'unclassified',
] as const
export type SpendingCategory = typeof spendingCategories[number]

export interface MovementSplit {
  amount: DecimalString
  flowType?: FlowType
  category?: SpendingCategory
  tags?: readonly string[]
}

export interface Movement {
  id: string
  accountId: string
  effectiveDate: EffectiveDate
  recordedAt?: Instant
  /**
   * Signed change to the account's value from a net-worth perspective: receipts positive, payments negative.
   * On a liability account a repayment is positive (debt falls) and a draw negative.
   */
  amount: DecimalString
  currency: Currency
  flowType: FlowType
  category?: SpendingCategory
  tags?: readonly string[]
  /** Both legs of an own-account transfer share this id; legs may book in different months. */
  transferGroup?: string
  /** An included account on the other side (e.g. the liability for debt principal, the company for a contribution repayment). */
  counterpartyAccountId?: string
  /** For a refund: the movement it refunds, whose category it offsets. */
  refundOf?: string
  splits?: readonly MovementSplit[]
  sourceRef?: string
  fingerprint?: string
  classificationSource?: 'manual' | 'confirmedTransfer' | 'rule'
  /** Exact execution rate: base currency per unit of the movement currency. */
  transactionFx?: { baseCurrency: Currency; rate: DecimalString }
}

export interface PriceQuote extends DatedInput {
  instrumentId: string
  /** Quantity unit the price is per; must match the position's unit. */
  unit: string
  currency: Currency
  price: DecimalString
  provider: string
}

/** `rate` is the amount of `toCurrency` per one unit of `fromCurrency`; direction is explicit. */
export interface FxRate extends DatedInput {
  fromCurrency: Currency
  toCurrency: Currency
  rate: DecimalString
  provider: string
}

/** Swedish BAS account-class sections; other charts map onto these. */
export type BasSection =
  | 'fixedAssets' | 'currentAssets' | 'cash' | 'equity' | 'untaxedReserves' | 'provisions'
  | 'longTermLiabilities' | 'currentLiabilities' | 'revenue' | 'materials' | 'otherExternalCosts'
  | 'personnel' | 'depreciation' | 'financialItems' | 'appropriations' | 'tax'

export interface CompanyStatementLine {
  section: BasSection
  accountCode?: string
  label: string
  statement: 'balanceSheet' | 'profitAndLoss'
  amount: DecimalString
}

export interface ShareholderContribution {
  id: string
  amount: DecimalString
  /** A conditional contribution (villkorat aktieägartillskott) carries a repayment right (§15.7, D-0016). */
  conditional: boolean
  effectiveDate?: EffectiveDate
  outstandingRepayable?: DecimalString
}

/** One month of company books (§15.2). `effectiveDate` is normally the month's last day. */
export interface CompanyStatement extends DatedInput, SourceEvidence {
  entityId: string
  month: Month
  currency: Currency
  lines: readonly CompanyStatementLine[]
  complete: boolean
  reconciled?: boolean
  equity: {
    opening: DecimalString
    result: DecimalString
    /** Contributions received this month. */
    contributions?: readonly ShareholderContribution[]
    dividends?: DecimalString
    /** Repayment of conditional contributions this month. */
    contributionRepayments?: DecimalString
    otherChanges?: DecimalString
    /** When given it must equal the bridge; otherwise the bridge is used. */
    closing?: DecimalString
  }
  /** Conditional contributions outstanding at month end, across all years. */
  outstandingConditionalContributions?: DecimalString
}

/** A personal guarantee of a company's obligations, shown as contingent exposure. */
export interface CompanyGuarantee extends DatedInput {
  accountId: string
  currency: Currency
  outstanding: DecimalString
  effectiveTo?: EffectiveDate
}

export type Depreciation =
  | { method: 'straightLine'; usefulLifeMonths: number; floorPerUnit?: DecimalString }
  | { method: 'decliningBalance'; annualRate: DecimalString; floorPerUnit?: DecimalString }

export interface Asset {
  id: string
  holderId: string
  name: string
  currency: Currency
  /** The physical account whose value the asset makes up. */
  accountId: string
  depreciation?: Depreciation
}

export type AssetEvent = DatedInput & { assetId: string; sourceRef?: string } & (
  | { kind: 'buy'; quantity: DecimalString; cost: DecimalString }
  | { kind: 'valuation'; unitValue: DecimalString }
  | { kind: 'comps'; unitValues: readonly DecimalString[] }
  | { kind: 'disposal'; quantity?: DecimalString; netProceeds: DecimalString; movementId?: string }
  | { kind: 'writeOff'; quantity?: DecimalString }
  | { kind: 'insuranceClaim'; amount: DecimalString }
  | { kind: 'settlement'; claimId: string; amount: DecimalString; final?: boolean; movementId?: string }
)

export interface Milestone {
  id: string
  date: EffectiveDate
  label: string
  /** The spending tag whose cost the flag's tooltip shows (D-0019). */
  spendingTagId?: string
}

export interface SpendingTag {
  id: string
  label: string
}

export interface ReportingPolicy {
  version?: string
  baseCurrency?: Currency
  /** IANA timezone for month-end cutoffs; default Europe/Stockholm (D-0010). */
  timezone?: string
  /** Owners whose shares count; default every owner (household view). */
  ownerIds?: readonly string[]
  sourcePrecedence?: SourcePrecedence
  fxProviderPrecedence?: readonly string[]
  /** FX older than this many days at the cutoff is flagged stale (still used). */
  fxMaxAgeDays?: number
  freshnessLimitDays?: Partial<Record<AccountType, number>>
  /**
   * What happens to negative company equity covered by a personal guarantee:
   * `contingent` (default) floors the value at zero and reports the covered deficit as contingent exposure;
   * `counted` also subtracts the covered deficit from net worth.
   */
  guaranteedDeficit?: 'contingent' | 'counted'
}

export interface ValuationData {
  accounts: readonly Account[]
  /** Needed to keep accounts held by a company out of totals when the company is counted at equity. */
  entities?: readonly Entity[]
  pockets?: readonly Pocket[]
  instruments?: readonly Instrument[]
  ownershipInterests?: readonly OwnershipInterest[]
  observations?: readonly Observation[]
  snapshotSets?: readonly SnapshotSet[]
  prices?: readonly PriceQuote[]
  fxRates?: readonly FxRate[]
  companyStatements?: readonly CompanyStatement[]
  guarantees?: readonly CompanyGuarantee[]
  assets?: readonly Asset[]
  assetEvents?: readonly AssetEvent[]
  /** Used by the month valuation only for transfers in transit across the cutoff. */
  movements?: readonly Movement[]
}

export interface CloseInput {
  month: Month
  /** Only inputs recorded at or before this instant are eligible. */
  inputCutoff: Instant
  data: ValuationData
  policy?: ReportingPolicy
}
