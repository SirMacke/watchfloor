# Write path

Mutations and the entry screens' form data. Types: `shared/types/write.ts`. Route table: `routes.ts`; every
route file under `server/api` is one line, `export default writeRoute('POST /api/...')` (a test checks the
files and the table agree). Handlers are framework-free (`WriteContext` → result), so `test/write.test.ts`
runs them through the real gate decision (`authorize`) on in-memory PGlite.

| Route | Does |
|---|---|
| `GET /api/entry/context`, `GET /api/entry/movements?month=` | Choices for the forms, including the named import formats of the importer registry (`importFormats`); movements for tagging |
| `POST /api/entities` | Person or company entity |
| `PUT /api/entities/:id/ownership` | A holder's share of a company: `{ holderId, percent }`, 0 < percent ≤ 100 |
| `POST /api/accounts`, `PATCH /api/accounts/:id` | Create/edit; a mode change is effective-dated (`modeFrom`); `companyId` links a company account to its company (or `null`). Both answer `{ id, slug }`: the slug comes from the name, and a rename moves it while the old slug keeps working (D-0025). `:id` in every account route is the id or the slug |
| `POST /api/accounts/:id/close`, `/reopen`, `/pockets` | Lifecycle; currency pockets |
| `POST /api/accounts/:id/values` | Manual value for a month: balance (mode total) or pockets + holdings (mode components). A cash account in mode total may add `accrued`: interest not paid out yet, beside the balance (D-0030) |
| `POST /api/values/accrued-notes` | Values whose note says "incl. accrued interest Y": lists them (dry run), or with `{"apply": true}` stores each again with the accrued part named |
| `POST /api/imports/inspect`, `/preview`, `POST /api/imports` | CSV header sniff (returns the detected `encoding`; a file with no header columns or binary content is refused with 422 `unreadable`); parse + compare; commit with the preview token. Without `csv.encoding` the file is read as UTF-8, else Windows-1252 |
| `POST /api/imports/named/inspect`, `/named/preview`, `POST /api/imports/named` | Named formats (`NAMED_FORMATS` in `@watchfloor/importers`): detect + source accounts; map + compare; commit (`imports-named.ts`) |
| `GET /api/imports/archive`, `POST /api/imports/archive/reparse` | Recent imports with archive state and a display `label` from the registry; decrypt an archived import and preview it again |
| `GET /api/jobs`, `POST /api/jobs/fx-backfill`, `/fx-refresh`, `/kraken`, `/price-backfill`, `/price-refresh` | Market-data jobs (`server/jobs/README.md`) |
| `GET /api/instruments`, `POST /api/instruments/:id/prices` | Held instruments with their newest price and its source; a price entered by hand, `{ date, price, currency? }`, in the instrument's currency (D-0034) |
| `POST /api/closes`, `POST /api/closes/corrections` | Close a month; superseding revisions with a reason |
| `POST /api/tags`, `PUT /api/movements/:id/tags`, `POST /api/milestones`, `DELETE /api/milestones/:id` | Tags and milestones |
| `GET /api/rules`, `POST /api/rules`, `PATCH /api/rules/:id`, `DELETE /api/rules/:id` | Own categorisation rules (D-0033): `{ match, category }` or `{ match, flow }`, `enabled` |

Rules:

- Gate first (`plugins/00-security.ts`: Access JWT, Origin on mutations, `no-store`); `http.ts` then requires
  `application/json` on mutations (415 otherwise), so a cross-site form post fails even if Origin checks were
  bypassed. Every successful mutation writes one `audit_event` (type, actor `sub`, target id; never amounts).
- **Company link and share:** a `company` account linked to a company entity (`companyId`; set here or by an SIE4
  import) is valued at book equity × the holder's share. The share is one `ownership_interest` row per holder and
  company: a first share counts from `OWNERSHIP_FROM_START` (the whole history) and a later one corrects the row in
  force in place, so past months are restated on the next valuation (closed months keep their revision until
  corrected). Shares of all holders in a company may not exceed 100 % (409 `share_exceeded`). A link is refused on
  other account classes and dropped when the class changes. Not done: a dated change of share (sold half in June).
- Manual values are observations with `source_kind = statement`, `source_scope = manual` and a deterministic
  fingerprint: re-submitting is a no-op, a new value for the same date is a new row with `revision_of`. A
  components entry is a complete snapshot set by default (missing components are retired).
- **Accrued interest** (D-0030, `values.ts`, `accrued.ts`): with `accrued`, `balance` is what can be withdrawn and
  the stored amount is `balance + accrued`, with `observation.accrued` naming the part. Without it nothing differs,
  the fingerprint included. `POST /api/values/accrued-notes` is for values stored before the field existed, as one
  total with a note such as "Statement balance 10150.00 incl. accrued interest 150.00": it reads the accrued part
  (and the balance, when stated) from the note and answers `found` (value, accrued part, what is left) and
  `skipped` with a reason. Nothing is written without `{"apply": true}`; then each found value is inserted again
  as a revision of the original with the same amount, so no total moves, and a second run finds nothing.
- Imports are stateless: preview and commit both re-parse the uploaded bytes; the commit must carry the preview
  token (hash of checksum and options). Re-importing inserts nothing (source identity per row; `import_file` by
  checksum is reused).
- **Raw-file archive** (plan §6, §8; `imports-archive.ts`, `utils/crypto.ts`): every commit stores the uploaded
  file(s), parser id and version and the approved options as one AES-256-GCM payload under a fresh data key,
  wrapped by the master key (also AES-256-GCM); the header names the key version, and the checksum is bound as
  associated data. Files are content-addressed (`<aa>/<checksum>.wfa`) under `WATCHFLOOR_ARCHIVE_DIR`;
  `import_file` records `archived_path` and `key_version` next to its checksum and parser version. A commit with
  `archiveId` in place of the file re-parses the archived bytes. Without `WATCHFLOOR_MASTER_KEY` (or
  `WATCHFLOOR_ARCHIVE_DIR`) in production the commit is refused with 409 `archive_unavailable` before anything is
  written; outside production a key is generated once into `.data/master.key` and archives go to `.data/archive`
  (both gitignored; a temp folder under Vitest). `WATCHFLOOR_MASTER_KEY` is 32 bytes as base64 or hex, or a ring
  `v2:<key>,v1:<key>` (first encrypts, all decrypt); `WATCHFLOOR_MASTER_KEY_VERSION` names a single key
  (default `v1`). Back the key up with the database backups: without it the archive cannot be read. Not done
  yet: retention policy, re-encryption on rotation.
- **Named formats** (`imports-named.ts`): files are sniffed by header (or as an eToro workbook); each source
  account, portfolio or currency balance is mapped onto a Watchfloor account (or skipped). Rows keep the source
  ref in `source_scope` (`named:<format>:<ref>`), which is how a re-import remembers the mapping. Transfer legs
  the parser paired, and legs matching an unlinked stored movement in another account (opposite amount, same
  currency, within four days), get one `transfer_group` on approval and become `transfer` flows; links to stored
  legs are applied right after the commit (re-importing completes them if interrupted). Wise and PayPal mark a
  transfer or payment to or from the owner's own name as an own-account transfer; the names are `named.ownNames`
  (shown in the mapping step, part of the preview token and the archived options) and default to the person
  entities' names. For an account with
  movements and a same-scope anchor (a stored manual, statement, API or imported balance dated no earlier than the
  first movement, or one entered in the wizard), month-end values are walked from the anchor
  (`reconstructMonthEndBalances`) and stored with `source_kind = reconstructed`, `confidence = estimated`; a month
  that already has a non-reconstructed value for that account and currency is left alone. Account totals are
  rebuilt only for cash and P2P accounts (P2P lending moves cash into principal at cost, so it is excluded);
  components accounts get the cash pocket; eToro is never walked (its own summary anchors are total equity).
- **Holdings** (Avanza, Montrose; `monthEndHoldings` in `@watchfloor/importers`): month-end positions per ISIN
  from the first trade to the file's last row are stored as `scope = position` rows (`source_kind = reconstructed`,
  `confidence = estimated`, `source_scope = holdings:<format>`, unit = ISIN, instrument by ISIN and quote currency,
  kind `fund` for fractional units or a fund name), and the last trade price per instrument and month as a price
  (provider `trade:<format>`). This does not depend on `named.reconstruct`; `named.holdings: false` turns it off.
  Month ends still to come and months outside the account's life are left out. The preview counts new rows
  (`holdings`) and file prices (`prices`); the commit returns what it inserted. A re-import inserts only new months.
  On a total-mode account the positions only fill the account page's holdings list; the total stays the value.
- Browser check: `test/import-named-flows.mjs` (dev server) or `test/import-named-prod.mjs` (production build
  behind a synthetic Access assertion) drives the named wizard, re-import and archive re-parse.
- SIE4: statement lines per company and month in the natural sign convention (`packages/db` README), replacing
  that month's lines; derived lines without an account are keyed `<section>*`. Contributions come from the
  opening 2093 balance and each voucher's net 2093 movement, with the wizard's conditional flag; repayments
  reduce the oldest contribution in the same file (not across files yet).
- Closes use `@watchfloor/domain` (`closeMonth`, `publishCorrection`) on `loadValuationData` from
  `packages/db/src/repo/write-valuation.ts`, and store the engine revision in `close_revision.inputs`
  (`format: domain-close-1`) with `results = { classes, assets, liabilities, net, state, gaps, valuation }`
  (same summary shape as the demo seed). Revisions without that format (demo seed) are never corrected.
  Not yet mapped into close inputs: the asset register, company statements, guarantees.

Browser check: `test/entry-flows.mjs` (see its header) drives every screen on an empty dev database, from the
first-run guide to closing a month from Data. `test/ui-captures.mjs` captures the screens and interaction states
a UI review looks at (demo seed or empty database, 1440 and 390 px) without saving anything.
