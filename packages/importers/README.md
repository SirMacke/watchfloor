# @watchfloor/importers

Offline file parsers for the import pipeline in `00-PLAN.md` §6, the cash-flow
layer (§15.1) and company books (§15.2). Each parser turns a file into typed
**candidates** plus warnings. Nothing here touches the network or the database.
The app previews the candidates, the user approves them, and the commit happens
elsewhere.

All amounts are decimal strings (`decimal.js`, never floats). Dates are ISO
`YYYY-MM-DD`.

## Shared contract (`src/shared.ts`)

- `ObservationCandidate`: `accountRef`, `scope`, `effectiveDate`, `amount` or
  `quantity`, `unit` and `sourceFingerprint`.
- `MovementCandidate`: `accountRef`, `date`, signed `amount` (inflow
  positive), `currency`, `description`, optional `counterparty` and
  `flowTypeHint`, and `fingerprint`.
- `ParseResult`: `parserId`, `parserVersion`, `candidates` and `warnings` (`code`,
  `message`, optional `line`). A bad row becomes a warning. A malformed file
  throws `ImportParseError`.
- `stableFingerprint(fields, ordinal)`: sha256 over NFC-normalised,
  whitespace-collapsed canonical fields plus a file-scoped ordinal.
  Exact duplicate rows in one file get ordinals 0, 1, 2, … in file order.
  Re-importing the same file, or the same rows reordered or with different line
  endings, gives the same fingerprints, so a re-import is a no-op.
- Limits (`IMPORT_LIMITS`): 8 MiB per CSV, 64 MiB per SIE file, 64 KiB per
  record, 100 000 CSV records, 2 000 000 SIE lines and 40 digits per number.
  Parsing is synchronous and linear in input size, so these limits also cap
  run time.
- `parseDecimal`: `1 234,56`, `-1 234,56`, `1.234,56`, NBSP thousands, U+2212
  minus, and `1234.56`. In `auto` mode a comma or space selects the Swedish
  format, so a bare `1.234` reads as 1.234. Pass `numberFormat: 'swedish'` for
  dot thousands without decimals.
- `parseDate`: `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY` and `YYYYMMDD`, with
  calendar validation.

## Generic CSV mapper (`parseCsv`)

```ts
parseCsv(bytes, {
  accountRef: 'acct-1',
  encoding: 'cp1252',                 // 'utf-8' (default, BOM stripped) | 'latin1' | 'cp1252'
  delimiter: 'auto',                  // , ; tab |, chosen by consistent column count
  headerRow: 1,                       // or false, then map columns by index
  columns: { date: 'Bokföringsdag', amount: 'Belopp', description: 'Text', balance: 'Saldo' },
  // or { debit: 'Ut', credit: 'In' } instead of amount
  dateFormat: 'YYYY-MM-DD', numberFormat: 'auto', defaultCurrency: 'SEK',
  signConvention: 'inflow-positive',  // 'outflow-positive' inverts movements
  rowOrder: 'newest-first',           // decides which row gives a day's end balance
})
```

In `auto`, a number such as `4,500` or `1.234` is read the way the file's other
mapped numbers show. A lone comma with nothing to go by, or either form in a file
that shows both, becomes a warning. `decimal-dot` also takes comma thousands in
correct groups. These rules are the mapper's; `parseDecimal` sees one number.

Dates that all run against `rowOrder` override it, per currency; when half or more
do, the order is kept. A currency with one day goes by the whole file. Both give a
`row-order` warning if a balance depends on it.

The mapper emits one movement candidate per valid row. When a balance column is
mapped, it also emits one end-of-day `pocket` observation per date and currency.
`preview` reports the row count, date range, per-currency inflows, outflows and
net, and in-file duplicates (first line, duplicate line and fingerprint).

## SIE4 parser (`parseSie4`)

- **Decoding:** bytes are decoded as PC8 (CP437) as `#FORMAT PC8` declares. A
  non-ASCII file that is valid UTF-8 is decoded as UTF-8 with a warning,
  because some programs write UTF-8 under a PC8 header. Use `encoding` to force
  a decoding.
- **Records:** `#FLAGGA #PROGRAM #FORMAT #GEN #SIETYP #FNAMN #ORGNR #RAR #KPTYP
  #VALUTA #KONTO #KTYP #SRU #IB #UB #RES #PSALDO #VER` with `#TRANS`, `#RTRANS`
  and `#BTRANS`. Quoted fields (`\"` escapes) and `{dim obj …}` lists are
  supported. Removed lines (`#BTRANS`) and the `#TRANS` copy that follows an
  `#RTRANS` are kept for audit but do not affect the ledger. Unknown labels give
  one warning each.
- **Monthly statements per `#RAR` year:**
  - **Opening balances:** each year starts from its `#IB`.
  - **Postings:** dated postings are added on their transaction date, falling
    back to the `#VER` date.
  - **Without vouchers:** account-level `#PSALDO` monthly changes are used. If
    they only tie to `#UB` when read as month-end balances, they are read that
    way.
  - **Year-end anchor only:** with only `#UB`/`#RES`, the parser builds one
    statement for the whole year.
  - **Broken fiscal years:** periods that do not follow the calendar year are
    supported.
- **BAS sections** (first four digits, overridable via `accountMappings`
  within the same statement):

  | Range | Section |
  |---|---|
  | 10–13 | Fixed assets |
  | 14–17 | Inventory and receivables |
  | 18 | Short-term investments |
  | 19 | Cash and bank |
  | 2080–89 | Share capital (and restricted equity) |
  | 2091 | Retained earnings |
  | 2093 | Shareholder contributions |
  | 2098 | Prior-year result |
  | 2099 | Result for the year |
  | other 20 | Other equity |
  | 21 | Untaxed reserves |
  | 22 | Provisions |
  | 23 | Long-term liabilities |
  | 24–29 | Current liabilities |
  | 3 | Revenue |
  | 4 | Cost of goods |
  | 5–6 | Other external costs |
  | 70–76 | Personnel |
  | 77–79 | Depreciation |
  | 80–88 | Financial items |
  | 8900–8989 | Tax |

  Accounts 8990–8999 are result-closing transfers. They are excluded from the
  P&L.
- **Sign presentation:** assets, liabilities and equity are positive when they
  hold their normal balance. P&L lines show their effect on the result, so
  revenue is positive and costs are negative.
- **Result enters equity once:**
  - **Result for the year:** this section always equals the fiscal YTD result.
    It holds the part already transferred to 2099 by the closing entry and a
    "Result not yet transferred" line for the rest.
  - **Undisposed prior-year result:** any other balance on 2099, such as last
    year's result before the AGM disposition, is shown under prior-year result.
- **Equity bridge (fiscal YTD):** opening + contributions + share issues +
  result − dividends − contribution repayments ± other = closing, with
  `difference`.
  - **With vouchers:** each equity voucher is classified by `equityEvents` (by
    series and number), then by the account's `equityMovement` mapping, then by
    heuristics:
    - a 2093 credit is a contribution;
    - a 2093 debit is a contribution repayment;
    - a credit to 2080–2089 is a share issue;
    - a debit to equity with a credit to 2898 is a dividend.
  - **Without vouchers:** the bridge uses account deltas, and the unexplained
    remainder goes to other changes.
  - **Conditional contributions:** a contribution is conditional only when the
    user sets `accountMappings['2093'].conditionalContribution`. The account
    line then carries the flag, and `conditionalContributions` reports the
    outstanding balance.
- **Reconciliation:** derived year-end balances are compared with `#UB`, and
  P&L totals with `#RES`. Differences are listed per account. Other warnings
  cover unbalanced vouchers, `#IB` against the prior `#UB`, `#PSALDO` against
  vouchers, and accounts outside BAS 1000–8999.
- **Coverage:** months up to `coverageThrough[year]` are `covered`.
  - **Default:** without a confirmed date, a year counts as covered when it
    reconciles and is a prior year, or `#GEN` is after its end.
  - **Otherwise:** months are `unverified`. Open-year exports therefore need
    the user to confirm a coverage date.
- **Candidates:** the parser emits one book-equity `account_total` observation
  per covered month (D-0008). `company.contentFingerprint` hashes the
  normalised financial content without `#GEN` or `#PROGRAM`. A re-export that
  changes nothing financial therefore produces no new revision.

## Fixtures and tests

Every fixture in `test/fixtures` is synthetic. `pnpm run fixtures`
(`tsx test/fixtures/generate.ts`) regenerates them deterministically:

- `bank-swedish.csv`: cp1252, `;` separators, Swedish numbers, newest first,
  balance column, one exact duplicate.
- `bank-iso.csv`: UTF-8 with BOM, `,` separators, ISO dates, debit and credit
  columns, EUR.
- `ovningsbolaget-fiktiv-ab.se`: PC8, a fictional AB over 14 months in two
  fiscal years:
  - share capital 25 000;
  - a conditional contribution of 50 000;
  - losses in both years and an AGM disposition;
  - one corrected voucher using `#RTRANS` and `#BTRANS`;
  - `#PSALDO` rows and year-end closing entries.

`.gitattributes` there keeps fixture bytes and line endings intact. Never add
real exports.

Named-importer fixtures live in `test/named/fixtures` and are regenerated by
`npx tsx test/named/fixtures/generate.ts`. They copy each format's bytes (BOM,
separators, locale numbers) with invented accounts, names, ISINs and amounts.

```sh
npx vitest run                          # in packages/importers
npx tsc --noEmit -p packages/importers  # from the repo root
```

## Named importers (`src/named/`)

Parsers for specific export formats. Each exports a `parse…` function and a
`NamedParserInfo` (`id`, `version`, `detect(headerRow)`), and returns a
`NamedParseResult`: `candidates`, `warnings` and a `summary` (row, movement,
observation and skipped counts, date range, currencies, account refs, per-type
counts). `detectNamedFormat(headerRow)` returns the ids whose header heuristic
matches. An empty list means "use the generic CSV mapper".

**Movements** are `NamedMovementCandidate`s, the shared `MovementCandidate` plus:

- `flowType`: `deposit | withdrawal | transfer | buy | sell | dividend |
  interest | fee | tax | fx | payment | refund | other`. `flowTypeHint` maps it
  onto the shared hint:
  - deposit, withdrawal and transfer → `transfer`;
  - buy, sell and fx → `investment_reallocation`;
  - payment → `income` or `spending` by sign;
  - `other` → none.

  A deposit stays a transfer until the user marks it as income.
- `sourceType` (the provider's label, unchanged), `sourceId`, `instrument`
  (`name`, `isin`, `symbol`, `currency`, `assetType`), signed `quantity`,
  `price`, `fxRate`, `fee`, `cashAmount`, `realizedPnl`, `balanceAfter` and
  `fxCounter` (the other leg of a conversion).
- `transferHint` (`direction`, `counterpartyRef`, `label`, `confidence`)
  suggests that the row is one leg of a transfer between the owner's own
  accounts.
- `transferGroupHint` carries the same value on both legs of a conversion, and
  on both legs of a transfer that one import paired. A pair needs the same date
  and currency, opposite amounts and different accounts. Hints are never
  applied automatically; the preview shows them for approval.

Unknown type labels import as `other`, with one `unknown-type` warning per
label. Bad rows become `invalid-row` warnings, and running-balance gaps give
`balance-break`. Fingerprints follow the shared rule (canonical fields plus a
file-scoped ordinal for identical rows), so re-importing a file, or the same
rows reordered, is a no-op.

**Reconstruction helpers** (`src/named/reconstruct.ts`) mark their results
`derivation: 'reconstructed'` with the `anchorDate`. Plan §6 rule 2 applies:
use them only with a same-scope anchor and continuous movements.

- `reconstructMonthEndBalances(movements, anchor, { from, to, use })` gives
  month-end pocket balances by walking forward and back from one end-of-day
  balance.
- `reconstructMonthEndPositions(movements, { accountRef, opening })` gives
  month-end quantities per instrument from signed trade quantities. A closed
  position is reported once as zero.
- `monthEndHoldings(movements, { to })` gives, per account, those month-end
  positions up to `to`, the instruments behind them (name, ISIN, symbol, quote
  currency, `fund` when a quantity is fractional or the name says fund, else
  `security`) and the last trade price per instrument and month.
- `monthEndsBetween(from, to)`.

### Avanza transactions (`parseAvanzaTransactions`, id `avanza-transactions`)

The "Transaktioner" export puts all selected accounts in one file:

- **Encoding and layout:** UTF-8 with BOM (cp1252 fallback with a warning),
  `;` separators, decimal comma without thousands separators, ISO dates.
- **Columns:**
  - `Datum`, `Konto` (account number), `Typ av transaktion`,
    `Värdepapper/beskrivning`;
  - `Antal` (signed: sells are negative), `Kurs` (in the instrument currency);
  - `Belopp`: signed cash effect in the transaction currency, brokerage
    included;
  - `Transaktionsvaluta` (`Valuta` in older files), `Courtage`, `Valutakurs`,
    `Instrumentvaluta`, `ISIN`;
  - `Resultat`: realised result on sells.
- **Missing:** there is no balance column and no account-type column.

| `Typ av transaktion` | flowType |
|---|---|
| Köp / Sälj | buy / sell. Brokerage becomes a separate `Courtage` fee movement unless `splitFees: false` |
| Insättning / Uttag | deposit / withdrawal |
| Utdelning | dividend |
| Inlåningsränta, Utlåningsränta, Ränta, Utbetalning aktielån | interest |
| Utländsk källskatt, Återbetalning utländsk källskatt, Preliminärskatt…, Avkastningsskatt | tax |
| Uttag av riskkostnad (KF risk premium), ADR-avgift, other "…avgift" | fee |
| Intern överföring, Delåterköp AVA internt (KF partial surrender to another Avanza account), Överföring från delåterköp | transfer |
| DDL delåterköp via Dataclearingen (KF partial surrender to an external bank) | withdrawal |
| Valutaväxling | fx |

- **Transfers:** "Överföring till/från Avanzakonto N" gives a high-confidence
  hint pointing at that account's ref. "Uttag till N" gives a medium-confidence
  hint with the external account as its label. Both legs in the same file are
  paired.
- **Account types:** `accounts` maps account numbers to
  `{ accountRef, type }`. Without config, the type is inferred:
  - rows only a KF has (risk premium, yield tax, partial surrender) → `KF`;
  - cash rows only → `SPAR`;
  - anything with trades → `unknown`, because ISK and AF cannot be told apart
    from rows.

  A configured type that contradicts the rows gives `account-type-mismatch`.
- **Positions:** `avanzaMonthEndPositions(result, accountRef, opening?)`
  rebuilds month-end holdings; `avanzaMonthEndHoldings(result)` does it for
  every account up to the file's last row, with instruments and trade prices.
- **Known gaps:**
  - No balances, so cash needs an anchor such as an account statement or
    year-end report.
  - Fund switches, splits and security transfers depend on Avanza's labels.
    They import as `other` with their quantity.
  - The fee and holdings report (`vpavgifter_*.csv`) is not parsed.
  - The settlement-note download is not parsed. It can be an HTML page despite
    its `.csv` name.

### SaveLend transactions (`parseSavelendTransactions`, id `savelend-transactions`)

- **Format:** one CSV per portfolio. UTF-8 without BOM, `,` separators, dot
  decimals with up to four places, newest first.
- **Columns:** `Belopp`, `Typ`, `Datum` and ` Valuta` (with a leading space).
- **Portfolio:** it appears only in the file name, so the caller passes
  `{ portfolio, input }` per file. The account ref is `savelend:<slug>`.
- **Parsing:** rows go through the generic CSV mapper, then get typed.

| `Typ` | flowType |
|---|---|
| Insättning / Uttag | deposit / withdrawal |
| Depåöverföring | transfer, paired across portfolios |
| Investering, Köp (andrahandsmarknad) | buy |
| Kapitalbelopp (principal repaid), Försäljning (andrahandsmarknad) | sell |
| Ränta, Dröjsmålsavgift (late-payment fee paid to the lender) | interest |
| Serviceavgift | fee |
| Skatt (preliminary tax on interest) | tax |

`savelendLoanBook(movements, { accountRef, opening? })` returns month-end cash,
principal at cost and interest year to date. It also returns reconstructed
`pocket` (cash) and `account_total` (cash + principal) observations.

**Known gaps:**

- There is no balance column.
- Principal is at cost, with no impairment or recovery status. Take those from
  the yearly statement.
- `Forward flow` rows are not identified yet. They import as `other` and move
  cash but not principal.
- A zero opening balance is only right when the file starts at the first
  deposit.

### Wise statements (`parseWiseStatements`, id `wise-statement`)

- **Format:** the statement ZIP holds one CSV per currency balance; extract it
  before parsing. UTF-8, `,` separators, quoted cells, dot decimals,
  `DD-MM-YYYY` dates plus a `Date Time` with milliseconds, newest first.
- **Columns:** include `TransferWise ID`, `Amount`, `Currency`, `Description`,
  `Running Balance`, `Exchange From`/`Exchange To`, `Exchange Rate`,
  `Payer Name`, `Payee Name`, `Merchant`, `Total fees`, `Exchange To Amount`,
  `Transaction Type` (DEBIT/CREDIT) and `Transaction Details Type`.
- **Fees:** each fee is its own row with id `FEE-<id>`. `Total fees` on the main
  row is informational, so `Amount` alone reconciles to the running balance.

| Row | flowType |
|---|---|
| id `FEE-…` | fee |
| `CONVERSION` (or differing Exchange From/To) | fx. Both currency legs share `transferGroupHint` `wise-fx:<id>` |
| `MONEY_ADDED` | deposit, with a medium-confidence transfer hint |
| `TRANSFER` / `DEPOSIT` to or from a name in `ownNames` | withdrawal / deposit, with a high-confidence hint |
| `TRANSFER` / `DEPOSIT` otherwise, `CARD`, `DIRECT_DEBIT` | payment (a card credit is a refund) |
| `BALANCE_INTEREST` / `ACCRUAL_CHARGE` / `BALANCE_CASHBACK` | interest / fee / refund |

The parser emits end-of-day `pocket` observations from `Running Balance`, and
`balances` with the opening and closing balance per currency.

**Known gaps:** Jars, interest and stock balances have their own exports and are
not covered. Details types not listed above import as `other`.

### PayPal activity (`parsePaypalActivity`, id `paypal-activity`)

- **Format:** the "Activity download" CSV, with Swedish
  (`Aktivitetsrapport_<year>.CSV`) or English headers. UTF-8 with BOM, `,`
  separators, every cell quoted, oldest first.
- **Numbers and dates:**
  - Swedish locale: `DD.MM.YYYY`, decimal comma, NBSP thousands, U+2212 minus.
  - English: dot decimals with comma thousands.
- **Key columns:**
  - `Datum`, `Namn`, `Typ`, `Status`, `Valuta`;
  - `Brutto`, `Avgift` (signed, negative) and `Netto` (gross + fee);
  - `Transaktions-id`;
  - `Referensöverförings-id`, which links conversions and funding rows to
    their payment;
  - `Saldo`: the balance of that currency after the row;
  - `Saldoeffekt`: Kreditering, Debitering or Memo.

| `Typ` (Swedish / English) | flowType |
|---|---|
| Allmän valutaomvandling / General Currency Conversion | fx. Legs are linked by reference id, with `fxCounter` and `fxRate` filled |
| Allmän kortinsättning, Bankinsättning till PP-konto / General Card Deposit, Bank Deposit to PP Account | deposit |
| Allmänt kortuttag, Allmän överföring, Överföring påbörjad av användare / General Card Withdrawal, General Withdrawal, User Initiated Withdrawal | withdrawal |
| Återbetalning av betalning / Payment Refund | refund |
| Any "…betalning" / "…Payment" (Express Checkout, preapproved, mobile, mass pay) | payment |
| Holds and hold releases (reservation, kontoreservation) | other. They move `Saldo` and net out |

- **Memo rows:** rows with `Saldoeffekt` Memo (authorisations) are skipped and
  counted in `summary.skipped`.
- **Fees:** a non-zero fee becomes its own fee movement unless
  `splitFees: false`.
- **Balances:** end-of-day `pocket` observations per currency come from `Saldo`.
- **Known gaps:**
  - A card-funded payment shows the funding as a deposit into PayPal. The
    matching bank-side debit must be paired at review.
  - English date order is guessed: day first unless that is impossible.

### eToro statement (`parseEtoroStatement`, ids `etoro-statement/account-activity` and `…/closed-positions`)

The source is the account statement workbook
(`etoro-account-statement-<from>-<to>.xlsx`). `readEtoroWorkbook(bytes)` reads it
with ExcelJS (offline, 32 MiB and 200 000 rows at most) and returns
`{ accountActivity, closedPositions?, accountSummary? }`: sheets found by name, else
by header row; rich text and hyperlinks become text, formulas their cached result.
Callers with rows already extracted pass that object to `parseEtoroStatement`.

- **Cells:** numbers, text or `Date`s. `sheetDecimal` accepts doubles (rounded
  to 15 significant digits), `1,234.56`, `(12.34)`, `-` and `12 %`. Dates are
  `DD/MM/YYYY HH:MM:SS` text.
- **Account Activity:** columns `Date`, `Type`, `Details` (`SYMBOL/CCY`, or the
  deposit method), `Amount`, `Units / Contracts`, `Realized Equity Change`,
  `Realized Equity`, `Balance`, `Position ID`, `Asset type` and `NWA`, oldest
  first.
  - `Realized Equity` (cash plus invested amounts at cost) is a reliable
    running ledger.
  - `Balance` is free cash outside positions and copy portfolios. It does not
    move on copied trades.
- **Movement amount = `Realized Equity Change`,** so movements reconcile to the
  ledger. Trades keep the invested (negative) or returned cash in `cashAmount`,
  and sells carry `realizedPnl`.
- **Account Summary:**
  - gives `account_total` anchors from Beginning Unrealized Equity (dated the
    day before the start) and Ending Unrealized Equity (total equity including
    open positions);
  - puts all totals in `summaryValues`;
  - `summary-mismatch` warns when the ending realised equity differs from the
    last activity row.
- **Closed Positions:** parsed into `closedPositions` and
  `realizedPnlByMonth`. Compare them with `etoroActivityPnlByMonth(result)`.
  They produce no movements, because the activity sheet already has the
  closes.

| `Type` | flowType |
|---|---|
| Deposit / Withdraw Request (and … Cancelled) | deposit / withdrawal |
| Open Position / Position closed | buy (amount 0) / sell (amount = realised P/L) |
| Dividend | dividend |
| Overnight fee, Commission, Withdraw Fee (and … Cancelled), Deposit Conversion Fee, other "… fee" | fee. Commission and conversion fees with zero equity change keep the printed amount in `fee` |
| SDRT | tax |
| Interest, Interest payment, Staking | interest |
| Start Copy, Stop Copy, corp action: Split, Index price adjustment, Adjustment | other |

`ledger` gives end-of-day realised equity and free cash.

**Known gaps:**

- Timestamps carry no time zone; dates are taken as printed.
- Unrealised value exists only at statement boundaries. Months in between need
  the eToro API's daily snapshots or a manual anchor.
- The Dividends sheet (withholding tax) and the Financial Summary are not
  parsed.

### Montrose transactions (`parseMontroseTransactions`, id `montrose-transactions`)

- **Format:** UTF-8 with BOM (cp1252 fallback), `,` separators, quoted text, ISO
  dates, newest first. All selected accounts are in one file (`Konto`).
- **Columns:** `Datum`, `Typ`, `Konto`, `Värdepapper / Beskr.`, `Ticker`,
  `ISIN`, `Antal`, `Kurs` in `Kursvaluta`, `Totalt` (signed cash effect) in
  `Totalvaluta`, `Courtage` in `Courtagevaluta`.
- **Account ref:** `montrose:<Konto>`. `accounts` maps a `Konto` value to
  `{ accountRef, type }` (`ISK | AF | KF`); without it the type is inferred
  only when the value names it (`ISK …`, `Depå …`).

| `Typ` | flowType |
|---|---|
| Köp / Sälj | buy / sell, quantity signed by direction (buys positive) |
| Insättning / Uttag | deposit / withdrawal (Swish, Trustly and bankgiro give a medium-confidence hint) |
| Utdelning | dividend |
| Ränta, Inlåningsränta, "…ränta" | interest |
| Skatt, Preliminärskatt, Källskatt, Schablonskatt, "…skatt" | tax |
| Avgift, "…avgift" | fee |
| Överföring, Intern överföring | transfer, paired between accounts in the file |
| Växling, Valutaväxling | fx |

- **Brokerage:** a non-zero `Courtage` in the cash currency becomes its own fee
  movement. Whether `Totalt` already includes it is decided per trade from
  `Antal × Kurs` when price, total and brokerage share a currency; otherwise it
  is assumed included (one `courtage-assumed` warning). `courtageIncluded`
  forces either reading.
- **Positions:** `montroseMonthEndPositions(result, accountRef, opening?)`;
  `montroseMonthEndHoldings(result)` for every account, with instruments and
  trade prices.
- **Known gaps:** no balance column (cash needs an anchor); other type labels
  (security transfers, corporate actions) import as `other` with their
  quantity.

### Kameo transactions (`parseKameoTransactions`, id `kameo-transactions`)

- **Format:** `,` separators, quoted text, Swedish or dot decimals. The file is
  UTF-8 but some fields may carry Latin-1 bytes: `decodeLenientUtf8` reads valid
  UTF-8 sequences as UTF-8 and other bytes as Windows-1252 (`encoding-mixed`
  warning), `fixMojibake` repairs double-encoded labels, and type labels are
  matched by `labelIs` (case, diacritics and lost characters tolerated).
- **Columns:** `Valuta`, `Kontonummer`, `Kontotyp`, `Typ`, `Belopp`, `Saldo`
  (running balance of that sub-ledger), `Datum`, `Referens`, `Beskrivning`.
- **Sub-ledgers (`Kontotyp`):** `Tillgängligt för köp eller uttag` (available
  cash), `Reserverade belopp` (reserved cash), `Betalningsskyldigheter` (bid
  commitments, not part of the value).
- **Account ref:** one cash account per currency, `kameo:<CUR>`.

| Row | Result |
|---|---|
| Reserved `Insättning` +, reserved `Uttag` − with a payment reference | deposit / withdrawal |
| Reserved `Köp` − (paid out to a loan) | buy, loans + |
| Available `Köp` + (cancelled loan refunded) | sell, loans − |
| `Amortering` | sell, loans − |
| `Ränta`, `Dröjsmålsränta` | interest |
| `Växling` | transfer between the currency accounts, legs paired across currencies |
| Other moves between sub-ledgers (bid reservations, the `Uttag` pair referenced `Uttag`), commitments | not imported, counted in `internalRows` and `summary.skipped` |

- **Value per currency** = available + reserved `Saldo` + outstanding loans,
  emitted as one `account_total` per day. The loan book starts at zero, which
  is right only when the file starts at the first deposit: a non-zero opening
  balance (or loans below zero) gives `partial-history` and no values unless
  `openingLoans` is passed. `balances` holds the closing state per currency.
- **Checks:** `balance-break` per sub-ledger; `internal-imbalance` when the
  dropped sub-ledger moves do not net to zero.

### FundingPartner past transactions (`parseFundingpartnerTransactions`, id `fundingpartner-transactions`)

- **Format:** the "Past Transactions" xlsx, one workbook per currency. The
  header may sit under a title row (the first ten rows are searched). Cells are
  numbers, `Date`s or text (Swedish or dot decimals).
- **Columns:** `Transaktionsdatum`, `Låntagare`, `Lånenummer`, `Beskrivning`,
  `Valuta`, `Investerat belopp` (signed cash movement), `Avdrag` (principal
  repaid), `Bruttoränta`, `Dröjsmålsränta`, `Plattformsarvode`, `Nettoränta`,
  `Utbetalningdatum`, `Utbetalningsbelopp`, `Annan valuta`.
- **Account ref:** `fundingpartner:<CUR>`.

| `Beskrivning` | flowType |
|---|---|
| Inbetalning / Automatisk utbetalning | deposit / withdrawal (payout to the owner's bank) |
| Till annan valuta / Från annan valuta | transfer between the currency accounts, paired by date and `Annan valuta` |
| Utbetalning till låntagare | buy (loan disbursed) |
| Inbetalning från låntagare | sell for `Avdrag`, plus interest: gross interest and a platform fee when they reconcile, else the remainder (`interest-mismatch` when it differs from `Nettoränta`) |

- **Value per currency** = running cash + disbursed − sum of `Avdrag`, one
  `account_total` per day. Cash or loans below zero mean a partial history:
  `partial-history` and no values unless `opening` is passed.
- `runNamedImport` reads each workbook with `readWorkbookSheets` (ExcelJS, raw
  XML fallback).

### Revolut statement (`parseRevolutStatements`, id `revolut-statement`)

- **Format:** the personal account statement CSV, one file per currency,
  oldest first, Swedish (`Typ,Produkt,Startdatum,Slutfört datum,Beskrivning,
  Belopp,Avgift,Valuta,State,Saldo`) or English headers.
- **Rows:** completed only (`State` `KLAR`/`COMPLETED`); the others are skipped
  and counted per state (`skippedStates`, one `skipped-state` warning). The
  date is `Slutfört datum`.
- **Account ref:** `revolut:<product>` (e.g. `revolut:aktuellt`); sources are
  per product and currency.
- **Balance:** `Saldo` is the product's balance after `Belopp − Avgift`; a
  non-zero `Avgift` becomes its own fee movement. End-of-day `pocket`
  observations per product and currency.

| `Typ` | flowType |
|---|---|
| Påfyllning | deposit, medium-confidence hint |
| Kortbetalning, Uttag (ATM) | payment |
| Kortåterbetalning, Återbetalning, Cashback | refund |
| Växling | fx, legs in different currency files paired by `Startdatum` |
| Överföringen to/from a vault, savings or flexible account (description or product) | transfer, high-confidence hint, paired across products |
| Överföringen naming one of `ownNames` | withdrawal / deposit, high-confidence hint |
| Överföringen otherwise | payment |
| Ränta / Avgift / Utdelning | interest / fee / dividend |

**Known gaps:** money-market ("Flexibelt konto") and vault statements are
separate exports and are not parsed; the transfer leg on the current account is
hinted only.

### PDF bank statements (`src/named/pdf.ts`, `bank-pdf.ts`)

Text comes from pdf.js through `unpdf` (pure JavaScript; no fonts, scripts or network are loaded; at most
32 MiB, 500 pages, 400 000 text items; password-protected files are refused with a clear message).
`readPdfText` groups items on one baseline into lines and touching items into cells (`linesFromItems`).

- **Rows** (`statementRows`): a line whose first cell is a `YYYY-MM-DD` date (one or two date columns) and whose
  last two cells are amounts: the amount and the running balance. Amounts are Swedish (`-24 999,33`,
  `−1 234,50 kr`, `9000,00kr`); an amount and balance in one cell are split. Other lines (headers, page footers,
  `Referens …` continuation lines) are ignored, so the column positions never matter.
- **One run of text**: when a row comes out as one string (reading-order extraction), the balance is taken from
  the end and every way of reading the amount before it is kept (`Swish 3 12 450,00` → `12 450,00` or `450,00`);
  `settleRows` picks the one the running balance confirms (`ambiguous-amount` warning when only the first row is
  unsettled).
- **Order** (`settleRows`): newest-first statements are reversed by their dates; same-date files are ordered by
  the balance chain. A row whose balance does not follow from the previous one gives `balance-break`.
- **Identity** (`assembleStatements`): a movement's fingerprint is the booking date, amount and running balance
  (plus an ordinal), not its text, so the same row read from two layouts or two overlapping statements is
  imported once (`overlap` warning with the count).
- **Balances**: end-of-day pocket balances from the running balance; the header balance as an extra value only
  after the last row (or for a statement without rows), dated as the bank prints it.
- **Flows** (`swedishBankFlow`) for statements without a type column: `Ränta…` interest, `Skatt…`/`Skatteverket`
  tax, `Återbet…`/`Cashback` refund, `Avgift…` fee, `Överföring`/`Överf.`/an account number a probable own
  transfer (medium hint), a text naming one of `ownNames` an own transfer (high), every non-interest/tax/fee row
  of a savings account an own transfer, everything else `payment`. Merchant categories are decided later by the
  domain's spending rules.

| Format | Id | Layout | Account ref | Printed balance |
|---|---|---|---|---|
| Skandia Kontoutdrag | `skandia-statement` | `Bokf.datum · Beskrivning · Belopp · Saldo`, newest first; empty period prints `Det finns inga transaktioner` | `skandia:<konto digits>` from the Innehavare table | `Saldo` on the print date (checked against later statements) |
| Northmill Kontoutdrag | `northmill-statement` | `Datum · Transaktion · Belopp · Saldo`, `kr` suffix, U+2212 minus, newest first; savings statement has no bank name in its text | `northmill:<kontonummer digits>` | Only without rows (it can include a booking of the next day) |
| Länsförsäkringar Kontoutdrag | `lansforsakringar-statement` | Two dates, `Beskrivning`, `Insättning / Uttag`, `Saldo på kontot`, oldest first, `Ingående saldo` row checked | `lansforsakringar:<kontonummer>` | `Saldo på kontot <period end>` |
| Länsförsäkringar Transaktionshistorik | same id | Two dates, `Transaktionstyp`, `Meddelande`, `Belopp`, `Saldo`, newest first | same | none (undated) |
| Froda / Fedelta Kontoutdrag | `froda-statement`, `fedelta-statement` | `Datum · Transaktionstyp · Meddelande · Belopp · Saldo` under `Kontohändelser under perioden`; Fedelta splits words (`K ontoutdrag`) | `froda:<kontonummer>`, `fedelta:<kontonummer>` | `Saldo` on the `Skapat` date |

Froda/Fedelta type labels: `Insättning`/`Uttag`/`Överföring` own transfers (high hint), `Ränta` and variants
interest, `Skatt` tax, `Avgift` fee, others `other` with `unknown-type`.

Fixtures: `test/named/fixtures/generate-pdf.ts` draws every layout with `pdf-lib` (invented data, deterministic
bytes): multi-page, twin rows, a misaligned amount, an amount and balance in one run, an invalid date, rows as
one run of text with an ambiguous amount, empty statements, the two LF layouts overlapping.

**Known gaps:** scanned (image-only) PDFs have no text and are not read; Skandia and LF statements without a
type column rely on the text, so an `Överföring` to another person reads as an own transfer until changed;
other banks' PDF layouts are not recognised (the generic CSV mapper or a value by hand still works).

### Running a named import (`src/named/run.ts`)

- `detectNamedFile({ fileName, bytes })` sniffs a file: a PDF whose first page matches a PDF statement
  layout (`container: 'pdf'`), an xlsx with an eToro Account
  Activity sheet or a FundingPartner sheet (header in the first ten rows), or a CSV whose
  header row (`;`, `,` or tab) matches a named parser. `format: null` means the generic
  CSV mapper (or SIE4).
- `runNamedImport(format, files, { ownNames })` runs the parser over one or more files of
  that format (Wise, Revolut and FundingPartner: one per currency, parsed together so
  conversions pair across files; SaveLend: one per portfolio, named from the file name
  by `savelendPortfolioFromFileName`; Avanza, Montrose and PayPal files are concatenated
  and broker transfers paired across files) and lists `sources`: one per source account
  (Avanza or Montrose account number, SaveLend portfolio, Kameo or FundingPartner
  currency account, eToro) or per currency balance (Wise, PayPal, Revolut product),
  keyed `ref` or `ref|CUR`, with rows, range and the broker account type. The web app
  maps each source key onto a Watchfloor account.
- `NAMED_FORMAT_INFO` gives each format's label, institution and parser version.

`test/named/fixtures/etoro-account-statement.xlsx` is the JSON fixture written as a
workbook by the generator (its bytes differ per run because the zip stores timestamps).
