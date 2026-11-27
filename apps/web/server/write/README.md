# Write path

Mutations and the entry screens' form data. Types: `shared/types/write.ts`. Route table: `routes.ts`; every
route file under `server/api` is one line, `export default writeRoute('POST /api/...')` (a test checks the
files and the table agree). Handlers are framework-free (`WriteContext` → result), so `test/write.test.ts`
runs them through the real gate decision (`authorize`) on in-memory PGlite.

| Route | Does |
|---|---|
| `GET /api/entry/context`, `GET /api/entry/movements?month=` | Choices for the forms; movements for tagging |
| `POST /api/entities` | Person or company entity |
| `POST /api/accounts`, `PATCH /api/accounts/:id` | Create/edit; a mode change is effective-dated (`modeFrom`) |
| `POST /api/accounts/:id/close`, `/reopen`, `/pockets` | Lifecycle; currency pockets |
| `POST /api/accounts/:id/values` | Manual value for a month: balance (mode total) or pockets + holdings (mode components) |
| `POST /api/imports/inspect`, `/preview`, `POST /api/imports` | CSV header sniff; parse + compare; commit with the preview token |
| `POST /api/closes`, `POST /api/closes/corrections` | Close a month; superseding revisions with a reason |
| `POST /api/tags`, `PUT /api/movements/:id/tags`, `POST /api/milestones`, `DELETE /api/milestones/:id` | Tags and milestones |

Rules:

- Gate first (`plugins/00-security.ts`: Access JWT, Origin on mutations, `no-store`); `http.ts` then requires
  `application/json` on mutations (415 otherwise), so a cross-site form post fails even if Origin checks were
  bypassed. Every successful mutation writes one `audit_event` (type, actor `sub`, target id; never amounts).
- Manual values are observations with `source_kind = statement`, `source_scope = manual` and a deterministic
  fingerprint: re-submitting is a no-op, a new value for the same date is a new row with `revision_of`. A
  components entry is a complete snapshot set by default (missing components are retired).
- Imports are stateless: preview and commit both re-parse the uploaded bytes; the commit must carry the preview
  token (hash of checksum and options). Re-importing inserts nothing (source identity per row; `import_file` by
  checksum is reused). **Raw files are not stored yet**; encrypted archiving (plan §6) is a later step.
- SIE4: statement lines per company and month in the natural sign convention (`packages/db` README), replacing
  that month's lines; derived lines without an account are keyed `<section>*`. Contributions come from the
  opening 2093 balance and each voucher's net 2093 movement, with the wizard's conditional flag; repayments
  reduce the oldest contribution in the same file (not across files yet).
- Closes use `@watchfloor/domain` (`closeMonth`, `publishCorrection`) on `loadValuationData` from
  `packages/db/src/repo/write-valuation.ts`, and store the engine revision in `close_revision.inputs`
  (`format: domain-close-1`) with `results = { classes, assets, liabilities, net, state, gaps, valuation }`
  (same summary shape as the demo seed). Revisions without that format (demo seed) are never corrected.
  Not yet mapped into close inputs: the asset register, company statements, guarantees.

Browser check: `test/entry-flows.mjs` (see its header) drives every screen on an empty dev database.
