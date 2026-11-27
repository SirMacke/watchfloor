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

```sh
npx vitest run                          # in packages/importers
npx tsc --noEmit -p packages/importers  # from the repo root
```
