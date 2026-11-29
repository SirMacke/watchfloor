# Adding an importer

A named importer turns one provider's export into the candidates the import wizard previews. It is a pure
function: bytes in, typed rows and warnings out. No network, no database, no clock. The pipeline around it
(detection, mapping onto accounts, preview, idempotent commit, encrypted archive, transfer linking, balance
reconstruction) already exists, so a new format is mostly one file plus registration and tests.

Read first: the public-safety rule in [`AGENTS.md`](../AGENTS.md) (synthetic data only, never a real export,
not even in a branch) and the parser contract in
[`packages/importers/README.md`](../packages/importers/README.md).

## Before you write code

1. **Is a named importer needed?** A bank CSV with date, amount and balance columns already works through the
   [generic CSV mapper](importers/generic-csv.md). Write a named importer when the file needs knowledge:
   transaction types, several accounts in one file, trades with quantities, loan principal, fees on separate
   columns, a locale the mapper cannot guess.
2. **Describe the format without your data.** Header row, delimiter, encoding (BOM?), number and date format,
   sort order, every transaction-type label you have seen and what it means, whether a running balance exists.
3. **Build a synthetic fixture** that reproduces those bytes with invented names, accounts, ISINs and amounts.
   Add it to the generator in `packages/importers/test/named/fixtures/generate.ts` so it can be rebuilt
   (`npx tsx test/named/fixtures/generate.ts` in `packages/importers`). PDF statements are drawn with `pdf-lib`
   in `generate-pdf.ts`, copying the column order and wording of the real layout. Include the edge cases: a duplicate
   row, an unknown type, a fee, a transfer between two accounts in the file, a currency conversion.

## The contract (`packages/importers/src/named/common.ts`)

Each importer module exports:

| Export | Purpose |
|---|---|
| `<NAME>_PARSER_ID` | Stable format id, `<provider>-<export>`, e.g. `examplebank-transactions`. Stored with every imported row; never change it |
| `<NAME>_PARSER_VERSION` | Bump when the same file would parse differently |
| `<name>Parser: NamedParserInfo` | `{ id, version, detect(headerRow) }`. `detect` must be specific: it may not match another format's header |
| `parse<Name>(input, options?)` | Returns a `NamedParseResult`: `parserId`, `parserVersion`, `candidates`, `warnings`, `summary` |

Candidates are `NamedMovementCandidate`s (a dated, signed cash movement with a `flowType`) and
`ObservationCandidate`s (a balance or value on a date). Rules:

- **Money is a decimal string.** Parse with `parseDecimal`/`optionalDecimal`, never `Number`.
- **Dates are `YYYY-MM-DD`** in the provider's own calendar day.
- **Signs:** inflow to the account positive, outflow negative.
- **`flowType`:** `deposit | withdrawal | transfer | buy | sell | dividend | interest | fee | tax | fx |
  payment | refund | other`. Unknown labels become `other` with one `unknown-type` warning
  (`UnknownTypes.note`); never guess silently.
- **Fingerprints:** build movements with `buildMovement(parserId, fingerprinter, fields)` and one
  `Fingerprinter` per parse, so identical rows in one file stay distinct and a re-import is a no-op.
- **Bad rows are warnings, bad files are errors.** Catch `ImportParseError` per row and add an `invalid-row`
  warning with the line; throw `ImportParseError` when the file is not this format at all.
- **Balances:** a running-balance column becomes end-of-day `pocket` observations (`endOfDayPockets`). Without
  one, return movements only; the app rebuilds month-ends from an anchor the user provides.
- **Transfers:** set `transferHint` when a row is probably a move between the user's own accounts, and use
  `pairTransfers` for both legs in the same import. Hints are shown for approval, never applied silently.
- **Limits:** use `readCsvFile` (CSV), `readWorkbookSheets` (xlsx) or `readPdfText` (PDF); they enforce the size,
  record and time limits.
- **PDF statements:** `src/named/pdf.ts` turns a PDF into lines and cells; `statementRows` finds rows that start
  with a date and end with the amount and the running balance, `settleRows` orders them and checks the balance
  chain, and `assembleStatements` (`bank-pdf.ts`) builds the movements and balances. A bank-specific module
  only reads its header (account number, period, printed balance) and decides each row's flow
  (`skandia.ts` is the shortest example). `detect` receives the first page's line texts.

## A minimal importer

A CSV with `Date,Type,Text,Amount,Currency,Balance`, oldest first (this compiles against the current
contract):

```ts
import { ImportParseError, parseDate } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, endOfDayPockets, hasHeaders, optionalDecimal, readCsvFile,
  summarize,
} from './common.js'
import type { NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo } from './common.js'

export const EXAMPLEBANK_PARSER_ID = 'examplebank-transactions'
/** Bump when the same file would parse differently; archived imports record it. */
export const EXAMPLEBANK_PARSER_VERSION = '1'

const HEADERS = ['Date', 'Type', 'Text', 'Amount', 'Currency', 'Balance'] as const

export const examplebankParser: NamedParserInfo = {
  id: EXAMPLEBANK_PARSER_ID,
  version: EXAMPLEBANK_PARSER_VERSION,
  // Specific enough not to match another format's header: detection takes the first parser that matches.
  detect: (header) => hasHeaders(header, HEADERS),
}

const TYPES: Record<string, NamedFlowType> = {
  Deposit: 'deposit', Withdrawal: 'withdrawal', Card: 'payment', Interest: 'interest', Fee: 'fee',
}

export function parseExamplebankTransactions(input: Uint8Array | string): NamedParseResult {
  const warnings: ImportWarning[] = []
  const { header, rows } = readCsvFile(input, { delimiter: ',', fallbackEncoding: 'cp1252' }, warnings)
  const [date, type, text, amount, currency, balance] = HEADERS.map((name) => columnIndex(header, [name]))
  const fingerprints = new Fingerprinter()
  const unknown = new UnknownTypes(warnings)
  const movements: NamedMovementCandidate[] = []
  const balances: { accountRef: string; date: string; currency: string; balance: string }[] = []
  const accountRef = 'examplebank:main'

  for (const { record, line } of rows) {
    try {
      const label = cell(record, type!)
      const flowType = TYPES[label] ?? 'other'
      if (flowType === 'other') unknown.note(label, line)
      const day = parseDate(cell(record, date!))
      const value = optionalDecimal(cell(record, amount!), 'auto')
      if (value === undefined) throw new ImportParseError('Missing amount', line)
      const cur = cell(record, currency!).toUpperCase()
      movements.push(buildMovement(EXAMPLEBANK_PARSER_ID, fingerprints, {
        accountRef, date: day, amount: value, currency: cur, description: cell(record, text!), flowType, sourceType: label,
      }))
      const after = optionalDecimal(cell(record, balance!), 'auto')
      if (after !== undefined) balances.push({ accountRef, date: day, currency: cur, balance: after })
    } catch (error) {
      if (!(error instanceof ImportParseError)) throw error
      warnings.push({ code: 'invalid-row', message: error.message, line })
    }
  }

  // Oldest first, so the last row of a day is that day's closing balance.
  const candidates = [...movements, ...endOfDayPockets(balances)]
  return {
    parserId: EXAMPLEBANK_PARSER_ID, parserVersion: EXAMPLEBANK_PARSER_VERSION, candidates, warnings,
    summary: summarize(candidates, rows.length, 0),
  }
}
```

The `accountRef` (`<provider>:<account>`) is the *source* account; the wizard maps each distinct ref onto a
Watchfloor account and remembers the mapping. A file with several accounts uses one ref per account.

## Register it

| File | Change |
|---|---|
| `packages/importers/src/named/<name>.ts` | The module above |
| `packages/importers/src/named/index.ts` | `export * from './<name>.js'` and add the parser to `namedParsers` |
| `packages/importers/src/named/run.ts` | Add the id to `NAMED_FORMATS`, an entry to `NAMED_FORMAT_INFO` (label, institution, version, `multiFile`, `ownNames`), the parser to `DETECTORS`, a `case` in `runNamedImport` (how several files combine; labels for the sources), and the id to `PER_CURRENCY` if each currency is its own balance |
| `apps/web/shared/types/imports.ts` | Add the id to `NamedFormatId` |
| `apps/web/server/write/imports-named.ts` | Add the id to `HOLDING_FORMATS` if unknown rows move securities or loan principal rather than spending; to `NO_RECONSTRUCTION` if balances must never be rebuilt from its movements |
| `packages/importers/README.md` | A section for the format: layout, type table, known gaps |
| `docs/importers/<name>.md`, `docs/importers/README.md` | The user guide (where to export, options, quirks) and the table row |

The wizard's list of recognised formats and the archive labels are built from `NAMED_FORMATS` and
`NAMED_FORMAT_INFO`, so a registered format shows up there without a UI change.

## Test it

- `packages/importers/test/named/<name>.test.ts`: detection (and non-detection of the other fixtures),
  every type label, signs, fingerprints stable across a re-parse and a reordering, warnings for a bad row and an
  unknown type, balances, transfer pairing. Copy the shape of an existing test such as `revolut.test.ts`.
- `packages/importers/test/named/run.test.ts`: the file is detected by `detectNamedFile` and runs through
  `runNamedImport`.
- `apps/web/test/imports-named.test.ts`: one end-to-end import (inspect → preview → commit → re-import
  inserts nothing).

```sh
pnpm test                                   # workspace packages
pnpm --filter @watchfloor/web test          # web, including the end-to-end import
pnpm typecheck
gitleaks detect --source . --config .gitleaks.toml --redact
```

Open the pull request with the format description from step 2, the fixture, and the known gaps.
