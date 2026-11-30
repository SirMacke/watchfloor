# @watchfloor/domain

The pure valuation engine: month-end resolution, close revisions, the net-worth waterfall, physical-asset
valuation, the cash-flow layer and projections. It does no I/O and touches no database, and the same input always
gives the same output. All arithmetic uses `decimal.js` at 50 significant digits (`Num`). Money and quantities
enter and leave as **decimal strings**, and are rounded only for display, after aggregation (plan §5.2 Rounding).

```sh
npx vitest run                          # inside packages/domain
npx tsc --noEmit -p packages/domain     # from the repo root
```

## API

| Function | Purpose | Plan |
|---|---|---|
| `valueMonth({ month, inputCutoff, data, policy })` | Resolve every account at a month-end into `MonthValuation` | §5.1, §5.2 |
| `closeMonth(input, { supersedes, reason, createdAt })` | Immutable `CloseRevision` with pinned inputs, policy and results, plus a SHA-256 `contentHash` | §5.3 |
| `replay(revision)` / `verifyRevision(revision)` | Recompute from pinned inputs (`identical`) / check the stored hash | §5.3 |
| `publishCorrection({ revisions, data, inputCutoff, reason })` | Superseding revisions for every closed month whose results change, as one batch | §5.3 |
| `currentRevisions(revisions)` | Latest revision per month, with chain checks | §5.3 |
| `buildWaterfall({ opening, closing, movements, fxRates, flowCoverage })` | Opening → closing net worth by cause | §11, research planning-domain §2 |
| `valueAsset(asset, events, { cutoff, inputCutoff, ownershipInterests })` | One physical asset: depreciation, comps, disposals, write-off, insurance | §5.1, research §5 |
| `cashFlow({ movements, from, to, coverage, … })` | Monthly income, consumption, savings, savings rate | §15.1 |
| `cashFlowBaseline(months)` | Median income and mean spending of the last 12 usable months | §15.4 |
| `tagCostSeries({ movements, tag, to })` / `withoutTagSpending(netWorth, series)` | Cumulative cost of a spending tag, and net worth without it | §15.5, D-0019 |
| `project({ start, horizonMonths, assumptions, paths })` | Deterministic monthly baseline plus named downside and upside paths, nominal and real | §15.4 |

Types for every entity (`Account`, `Pocket`, `Instrument`, `Observation`, `SnapshotSet`, `Movement`, `PriceQuote`,
`FxRate`, `CompanyStatement`, `CompanyGuarantee`, `Asset`, `AssetEvent`, `OwnershipInterest`, `Milestone`,
`SpendingTag`, `ReportingPolicy`) are in `src/types.ts` and exported from the index.

## Month-end resolution rules (`valuation.ts`)

- **Cutoff:** the month's last day at 23:59:59 in the policy timezone (default `Europe/Stockholm`, D-0010).
  A row is eligible when its effective date is on or before the cutoff and its `recordedAt` is on or before the
  input cutoff. A date-only effective date means that local calendar day.
- **One scope per account:** the effective-dated valuation mode decides. In `total` mode only account-scope
  observations count. In `components` mode only pockets and positions count. The engine never adds both.
- **Accrued part (D-0030):** an amount observation (account or pocket) may carry `accrued`, the part of the amount
  that is not paid out yet. The value is unchanged by it. The result names it per component
  (`accruedNativeAmount`, `accruedBaseValue`), per currency (`native[].accrued`), per account (`accrued`, owned, in
  base currency) and for the month (`totals.accrued`, asset accounts only). Each is present only when there is an
  accrued part, so results without one are byte-for-byte what they were.
- **Snapshot sets:** the latest complete set (observations with `complete: true` sharing a `snapshotSetId`, or a
  `SnapshotSet` envelope for an empty set) replaces earlier sets. A component missing from it is retired. A partial
  observation updates only its own component, and only if it is not older than the winning set.
- **Selection:** the latest effective date wins. Ties go to source precedence (per account or policy; default
  `manualOverride > statement > api = psd2 > import > reconstructed > derived`), then to the latest `recordedAt`,
  then to the id. Nested arrays in `sourcePrecedence` give equal rank. The engine does not check that an override
  has a reason or an audit record. That gate belongs to the API layer.
- **Positions:** a quantity is valued at the latest price on or before the cutoff, then at the latest FX rate on or
  before the cutoff. FX uses the most preferred provider that has a rate (default `riksbank`, `ecb`,
  `frankfurter`), and either direction is accepted. A missing price, a missing FX rate or a unit mismatch excludes
  that component and marks the month **incomplete**. The rate is never assumed to be 1. Zero amounts need no FX.
- **Freshness:** a selected value older than the account's limit (default 45 days for cash, P2P, companies and
  liabilities; 7 for brokerage and crypto; 366 for physical) is flagged `stale` but still counted. `carried` means
  the value predates the month. `estimated` covers reconstructed, derived or estimated evidence, depreciation and
  comps. FX older than `fxMaxAgeDays` (10) raises a `staleFx` issue.
- **Ownership:** effective-dated interests are resolved per account in the order account, company entity, holder
  entity. The first target with a started interest decides, so a share is applied once. `policy.ownerIds` narrows
  the result to those owners; it defaults to the whole household. A physical asset resolves asset first, then
  account, then holder.
- **Liabilities:** stored as a positive outstanding amount, reported as `value`, and subtracted once
  (`netWorthValue` is negative).
- **Companies (equity mode):** a `companies` account with `companyEntityId` takes the latest eligible
  `CompanyStatement` or account observation by the selection rule. Equity is the bridge opening + result +
  contributions − dividends − contribution repayments + other changes. When the statement states a closing
  equity, that figure is used and any difference is reported as `equityBridgeMismatch`. The value is equity ×
  share. Negative equity floors at 0. If a personal guarantee is recorded, the guaranteed part of the deficit is
  reported as `contingentExposure`. By default it is not counted in net worth; `guaranteedDeficit: 'counted'`
  subtracts it. Accounts held by a company that is valued at equity are `excluded`, so they are never counted
  twice. Outstanding conditional contributions are passed through per account (§15.7).
- **Physical accounts:** a `physical` account with assets in the register is valued from `assetAt`: carrying value
  plus any open insurance receivable, times the asset's share.
- **History states:** `preOpening` (before the first `opened` event; counts as 0 and is not a gap); `unknown` (no
  evidence, or no recorded opening date; `value: null`, the month is incomplete); `zero` (explicit zero, or an
  empty complete set); `closed` (a lifecycle event or a `closed` observation); `value`; `excluded`.
- **Funds in transit:** when a transfer group's legs between counted accounts book on both sides of the cutoff,
  the booked side's counter-amount is counted as cash in transit (`inTransit`, inside `byClass.cash`). A transfer
  across month-end therefore leaves net worth unchanged.
- **Output:** each account has a base-currency `value`, `native` values per currency, `components`, `provenance`
  ids (observations, sets, prices, FX, statements, asset events, guarantees, movements), `flags` (`stale`,
  `carried`, `incomplete`, `estimated`) and `issues`. Totals give `byClass` (cash, brokerage, companies, p2p,
  physical, crypto), `liabilities`, `assets`, `netWorth` and `contingentExposure`, plus `complete`.

## Close revisions (`revision.ts`)

`closeMonth` pins the full subset of data the close could see: entities, eligible dated rows and the transfer legs
needed for transit. It also pins the normalized policy, including `version`, and the results. All of it is
deep-frozen. `contentHash` is SHA-256 over canonical JSON (sorted keys) of month, input cutoff, policy, inputs and
results, so equal content always gives an equal hash and id (`YYYY-MM/rN/<hash12>`). `replay` recomputes from the
pinned copy alone.

`publishCorrection` re-closes every current month with the corrected data and a single new input cutoff. It returns
a superseding revision (`revision + 1`, `supersedes`, `reason`) only for months whose numbers, flags, provenance or
policy changed. The caller publishes the batch atomically. Old revisions are never edited, and they still replay to
their original numbers.

## Waterfall (`waterfall.ts`)

Lines: `externalFlows`, `incomeAndPriceChange`, `fxTranslation`, `feesAndTax`, `revaluations`,
`internalTransfers`, `coverageChange` and `unexplained`. They always satisfy opening + Σ lines = closing
(`balanced`).

- Flows are translated at transaction FX (`transactionFx`, or the rate on the movement date). For each account and
  currency, the account's own change is (ΔL − flows) × opening FX. FX translation is closing L × ΔFX, plus flows at
  opening FX minus flows at transaction FX. This assigns the interaction term to FX (research planning-domain §2).
- Own change goes to `incomeAndPriceChange` for companies, and for brokerage, crypto and P2P accounts listed in
  `flowCoverage`. It goes to `revaluations` for physical accounts. Everything else, including cash and liabilities,
  goes to `unexplained`, which is shown and never hidden.
- Movements: `income`, `spending` and `refund` count as external flows, as does a `transfer` without an internal
  leg. `interest` and `dividend` count as income. `fee` and `tax` have their own line. A transfer group whose legs
  are all on accounts inside the boundary, or a movement with an inside `counterpartyAccountId` (debt principal,
  contribution repayment, own-company dividend), goes to `internalTransfers`. A missing counterparty leg is
  mirrored, and the change in funds in transit is added, so internal transfers net to zero. An
  `investmentReallocation` inside one account moves no value and is ignored.
- Accrued interest (D-0030): the change of an account's accrued part (`NativeValue.accrued`) goes to
  `incomeAndPriceChange`, for every account type, and is taken out of the own change above. When the bank pays the
  interest, the `interest` movement is on the same line and the accrued part falls by what was paid, so the line
  holds what the period earned: the payout is a reclassification, never income twice.
- An account that is unknown, incomplete or changes ownership share in either month puts its residual in
  `coverageChange` and marks the waterfall `incomplete`.

## Physical assets (`assets.ts`)

Lots are kept first in, first out. Straight-line depreciation runs from cost to `floorPerUnit` over
`usefulLifeMonths`. Declining balance applies (1 − rate) for each elapsed year, fractional years included, down to
the floor. A `valuation` (a manual appraisal) or `comps` (the median of the unit values; estimated) replaces
depreciation for lots bought on or before its date. On a disposal, realised gain is net proceeds minus the
acquisition basis of the lots removed, reported gross and owned. A write-off removes quantity. An insurance claim
adds a receivable, and settlements reduce it (`final` closes it), so a theft with a later payout is counted once:
the payout lands as cash and the receivable falls by the same amount.

## Cash flow (`cashflow.ts`)

- Income is `income` (salary, **including own-company salary**, D-0016) plus positive `interest`. Disposable
  income is income plus signed `tax` lines.
- Consumption is `spending`, `fee` and interest paid, net of `refund` lines. A refund offsets the category of the
  movement named in `refundOf`, or its own category if none is named. Splits are respected.
- `transfer`, `investmentReallocation` and `revaluation` are excluded. `debtPrincipal`, `dividend` (excluded from
  income unless `includeDividends`) and `contributionRepayment` (a return of capital, never income) are reported
  separately.
- Savings rate = (disposable income − consumption) / disposable income. It is `null`, with `suppressed` reasons,
  when disposable income ≤ 0, when coverage is inadequate, or when a movement lacks FX. `coverage` is required:
  either intervals of complete movements per account, or `'assumeComplete'`. The required accounts default to the
  boundary's cash accounts. A missing feed is never shown as low spending.
- `tagCostSeries` sums spending, refund and fee lines that carry the tag (an asset purchase is a reallocation and
  is not counted). It returns the monthly and cumulative cost from the first purchase onward. `withoutTagSpending`
  adds that cumulative cost back to net worth for the hatched chart segment (D-0019). A milestone links to a tag
  through `spendingTagId`.

## Spending categories (`categorize.ts`, `spending-rules.json`)

Categories: housing, groceries, restaurants, transport, subscriptions, shopping, utilities, health, travel,
leisure, fees, other and unclassified (the `spending_category` enum, migration 0003).

- The rules are data: `spending-rules.json`, tried in order, first match wins. A pattern is matched against the
  movement's description and counterparty folded to lower-case ASCII words (`ICA NÄRA` → `ica nara`,
  `WWW.NETFLIX.COM` → `www netflix com`); it must cover whole words, and `*` stands for letters or digits inside a
  word (`apotek*`, `*trafikskola`).
- A rule has either a `category` (money out only) or a `flow`: `tax` (the tax agency, both ways), `transfer` (own
  brokers, savings banks, investment platforms, fund savings, shareholder contributions: both ways) or `income`
  (salary, student aid; money in). Tax, own transfers, investments and income are never spending.
- `classifyImported(movement)` applies them to an imported `spending`, `income` or `fee` movement; fees are
  `fees`; unmatched spending is `unclassified`. Other flows are returned unchanged.
- The web app applies the rules when an import is committed and again when the read model is built, for rows
  whose classification is `import` and that are not in a transfer group, so rule changes reach rows stored
  earlier. Rows classified by hand, by an owner rule or by a transfer link are never reclassified.
- An instance's own rules (its `rule` table, D-0033) go first: `withOwnRules(own)` compiles them once ahead of the
  built-in list, and the result is passed to `classifyImported`. `foldPattern` folds a pattern the way rules match.
- `isSalaryText` is the salary rule, used to split salary from other income on the Cash flow page.

Extend the list with generic merchants only (chains, platforms, public bodies), never personal names or accounts;
`test/categorize.test.ts` holds one example per category.

## Projection (`projection.ts`)

The projection starts from a `MonthValuation` or a `CloseRevision`. `startComplete` reports whether that close was
complete; the plan says to start from the last complete close. Each month runs in this order:

1. Each bucket grows by (1 + annual)^(1/12) − 1 on opening capital.
2. Income grows with inflation × (1 + real pay growth); spending grows with inflation.
3. Dated events are applied, with nominal or `real: true` amounts. For example, a conditional contribution
   repayment is `{ companies: -X, cash: +X }`, which leaves net worth unchanged.
4. The liability payment is taken from cash.
5. A positive surplus is allocated by the allocation shares, which must sum to 1 (default all to cash). A deficit
   draws on cash.

Real values are nominal values ÷ (1 + inflation)^(t/12). Default returns are a labelled preset: brokerage 6.5%
(Pensions Agency standard) and a flat carry of 0 elsewhere. Default paths are downside and upside at ∓2
percentage points on brokerage and crypto. Paths are named scenarios, not probabilities. `runHash` pins the start
revision, horizon, assumptions and paths.

## Not yet in the engine

- Consolidated company mode (§5.2 "later").
- Cross-rate FX through a third currency.
- TWR and XIRR.
- ISK and KF tax.
- P2P loan-book impairment bands. P2P is valued today as pockets plus amount positions.
- Monte Carlo simulation.
