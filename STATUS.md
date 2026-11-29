# Status

The project's live state for contributors and agents: what works, what is in flight, what is next.
Decisions are in `02-DECISIONS.md`, the plan in `00-PLAN.md`, research in `research/`, the design system in
`design/rev5/`.

## What works

- **Packages:** `packages/domain` (valuation engine, closes, waterfall, planning), `packages/db` (Drizzle schema
  and migrations, Postgres 17 or PGlite, synthetic demo seed), `packages/importers` (CSV mapper, SIE4, named
  formats), `packages/market` (Riksbank/ECB FX, Kraken prices), `apps/web` (Nuxt 4 app and API).
- **Data in:** accounts, manual month-end values (a total or currency pockets plus holdings), CSV import with a
  remembered column mapping, named importers (see `docs/importers/`), SIE4 company books, bank statement PDFs (Skandia, Northmill, Länsförsäkringar, Froda, Fedelta) with
  spending categories from `packages/domain/src/spending-rules.json`, an encrypted raw
  archive of every imported file (`WATCHFLOOR_MASTER_KEY`), reconstruction of month-ends from anchors, month-end
  holdings and trade prices rebuilt from Avanza and Montrose trades (listed on a total-mode account, not counted).
- **Pages:** Overview (net worth, change per class, history, allocation, forecast), Accounts with a page per
  account and per class, Cash flow, Planning, Data (the month to close next, missing values, import, sources,
  coverage), help for each importer at `/help/import`. Months that are not closed show as provisional.
- **Drill-down:** on the Overview, a class segment of the History chart, a row of the change table or an entry
  of the allocation shows that class alone, on its own scale, with a link to its page and a way back (Escape,
  Back, or picking it again). The state is the query, `/?class=brokerage` (`app/utils/drilldown.ts`).
- **Drill-down by account:** the class shown alone is stacked by the accounts in it (Companies by company,
  Brokerage by account), in the order and colours of the class page: the six largest, then "Other accounts".
  The column keeps the class's value; the detail lists the month's accounts, largest first; the key under the
  chart names the accounts that held something in the months on screen, each a link. A segment opens its
  account's page (click; second tap; arrow up and down, then Enter). The accounts come from
  `/api/assets/<class>/history` (`classHistory` in `details.ts`), asked for when a class is picked. What no
  account explains (a close published without them, cash in transit) is "Not split by account".
- **History by holding:** the chart of a broker account or a crypto wallet is stacked by holding in the colours
  of its holdings table: the largest holdings, "Other (n)", "Cash", and "Not broken down" for months before
  holdings were recorded (`holdingHistory` in `apps/web/server/services/details.ts`). An account valued by its
  total uses the positions on record at each month-end to explain the total; the column stays the valued
  figure. An account with no holdings on record keeps one column per month and says so.
- **Cash only on evidence:** on a broker account valued by its total, what the holdings at their prices leave
  of the total is "Cash" only as far as a cash balance on record says so (a pocket balance at least as new as
  the holdings, `cashOf` in `details.ts`). The rest is "Not broken down", with a line saying what it is, in the
  holdings table and in the chart. The table's head dates the prices ("At last trade prices, Aug–Oct 2026"),
  and a price from before the month in progress carries its day.
- **Addresses (D-0025):** accounts at `/accounts/<slug>`, asset classes at `/assets/<class>`. The slug follows
  the account's name; account ids, slugs from before a rename and the old `/accounts/<class>` pages redirect
  with a 301. The API takes a slug or an id.
- **Running it:** `pnpm demo` (synthetic data, no Docker), `pnpm local` (your own data on PGlite),
  Docker Compose for a server (`docs/self-hosting.md`). Auth is Cloudflare Access or `AUTH_MODE=local`
  (D-0024).
- **Backups (D-0026):** Compose has an optional `backup` service (profile `backup`, `deploy/backup/schedule.sh`)
  that runs `backup.sh` nightly with `DB_ACCESS=libpq`: no Docker socket, no host cron, only the age public key.
  `pnpm backup`, `pnpm restore-test` and `pnpm restore` do the same for `pnpm local` (`packages/db/src/backup/`).
  `backup.sh` from a host scheduler still works unchanged.
- **Checks:** unit and DB tests (Vitest, Postgres 17 in CI), typecheck, gitleaks over the history, a local-mode
  smoke test, the Compose overlay, backup and restore tests of both the host script and the `backup` service,
  an image build on `main`.
- **Scale:** every page answers in under 0.3 s on a real-scale instance (~60k movements, ~20k daily FX rates);
  scale tests hold them to a budget (`apps/web/server/README.md`, "Scale"). Until 2026-11-29 a P2P account page
  pinned the server for minutes (an FX scan per movement).

## In flight

- UI polish rounds from owner review: mobile layout and load performance.

## Next

- Close many past months at once ("close everything up to").
- Create and edit a plan in the UI; let the Overview forecast use the built-in assumptions.
- A settings page; buttons for FX backfill and price jobs; creating an SIE4 owner in the form.
- Accrued interest for savings accounts that credit interest once a year.
- Remaining audit items: U14 (dates), U17, U18, U20–U22, U25–U28.
- Draw negative net worth on the history chart.
- M4: a worker process and API connectors (PSD2 via Enable Banking, exchanges).

## Known gaps

- SaveLend "Forward flow" rows import as other.
- Planning's P2P wind-down is a fixed figure.
- The cash class page does not list transfers in transit.
- Entry tables for tags and the CSV column step use the older styling.
- Imported broker holdings are valued at their last trade price: no provider prices funds or ETPs by ISIN, and
  the import wizard does not show the holdings and prices counts that the API returns.
- A broker account valued by its total has no screen to record positions by hand: they come from an importer.
  Until then its history stays undivided.
- A read-model rebuild after a data change takes about 3 s on a real-scale instance.
- The README screenshots in `design/app-screenshots/` predate the drill-down and the history by holding.

## Hosting target

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare Access, or locally with
`AUTH_MODE=local`. See `docs/self-hosting.md`.
