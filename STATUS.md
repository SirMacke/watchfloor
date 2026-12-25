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
  of its holdings table: the largest holdings, "Other (n)", "Cash", the remainder, and "Total only" for a month
  without holdings on record (`holdingHistory` in `apps/web/server/services/details.ts`). An account valued by
  its total uses the positions on record at each month-end to explain the total; the column stays the valued
  figure. An account with no holdings on record keeps one column per month and says so.
- **Cash only on evidence:** on a broker account valued by its total, what the holdings at their prices leave
  of the total is "Cash" only as far as a cash balance on record says so (a pocket balance at least as new as
  the holdings, `cashOf` in `details.ts`). The rest is the remainder, named for what it holds (D-0037): "Price
  change and cash", or "Price change" beside a cash balance. It is a quiet step under the holdings, above the
  total, and an outlined segment in the chart. The table's head dates the prices ("At last trade prices,
  Aug–Oct 2026"), and a price from before the month in progress carries its day.
- **Account pages show what is known (D-0037):** a section is on a page only when there is data for it. A P2P
  account always has its value history, the interest of twelve months and its money in and out; balances,
  maturity, status and recovery come with a loan-book statement or event. A bank page has a side column that
  sums the account up (interest paid, accrued interest, the change over a year, what its statements cover),
  lists its currencies when there are several, and gives money in and out month by month. A broker page sums
  up the last twelve months (paid in, taken out, growth) and lists money in and out (deposits, withdrawals,
  payouts; one day's payouts as one row) without the rows that moved nothing. An emptied or closed account is its history. No cost is shown for a coin without a purchase
  on record. `apps/web/test/account-pages-check.mjs` checks every account kind in a browser at 1440 and 390 px.
- **Marking months (D-0037, D-0038):** one rule for every chart of months (account and class pages, the Overview
  and its drill-down, Cash flow), in `monthMarks` (`apps/web/app/utils/monthMarks.ts`). A month is set apart
  (faint, dashed) only when that tells months apart: the month in progress, and finished months that are not
  closed when closed ones are on screen. The chart's key names what is marked, and a month's detail says "Not
  closed" only next to closed months. Where nothing is closed, only the month in progress is marked, and Cash
  flow (finished months only) marks none and says in one line that its figures are provisional. The check above
  also runs against an instance without closes (`UNCLOSED_URL`).
- **Addresses (D-0025):** accounts at `/accounts/<slug>`, asset classes at `/assets/<class>`. The slug follows
  the account's name; account ids, slugs from before a rename and the old `/accounts/<class>` pages redirect
  with a 301. The API takes a slug or an id.
- **Base currency and timezone:** every label and time on the pages follows `WATCHFLOOR_BASE_CURRENCY` and
  `WATCHFLOOR_TIMEZONE`, on the server render and in the browser (the server puts its settings on each request,
  `server/plugins/instance.ts`; `app/plugins/instance.ts` carries them in the page payload, so they do not depend
  on `/api/meta`). A figure that is not converted keeps its own currency's label: an account's own currency, a
  company's books (statements, result, equity bridge), a physical register (cost, events, comps). The ISK/KF tax
  estimate is in SEK and is shown on a SEK instance only. `smoke:currency` renders the main pages of an EUR
  instance, fails on any "SEK" or Stockholm time, then adds a SEK account, a company with SEK books and an ISK
  account and checks each figure's label. Not done: a physical register with items in several currencies sums
  them unconverted (labelled "EUR + SEK").
- **Phones and tablets (D-0028):** under a coarse pointer every control is at least 44 px and every field has
  16 px text; a mouse keeps the dense layout. Up to 860 px the top bar takes two rows and its menu row stays
  when the page scrolls. A tap on a chart docks the month's detail at the edge of the screen away from the plot,
  and a sideways drag walks the months. The background starts still on a touch screen (the switch in the top
  bar lets it move). Fonts fall back to each platform's own. `apps/web/test/touch-check.mjs` checks all of it
  in a browser, from 320 to 1440 px.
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
- **Cash flow coverage (D-0027):** a month is complete when every cash account open in it has a complete
  statement, partial (spending shown, with the accounts it lacks) when some have, unknown when none has. The
  chart outlines a partial month's spending column, its detail (floating by mouse, docked by touch) gives the share
  of accounts covered and names the others, and a note under the chart counts the partial months
  (`apps/web/test/cashflow-partial-check.mjs` checks it in a browser at 1440 and 390 px). PDF
  statements and every named export record the months they list completely: an export over the period it states
  (file name, report year or summary; also the per-currency files of Wise's yearly zip), months without rows included (D-0031; evidence per format in
  `docs/importers/README.md`); `POST /api/imports/archive/coverage` (`{"apply": true}`) records them for imports from
  before. A cash account marked savings only is not waited for (D-0032); P2P and broker accounts never are.
- **Own categorisation rules (D-0033):** words in a movement's text → a category or an own transfer, kept in the
  instance's database and tried before the built-in list, on read. Cash flow lists the unclassified texts and the
  rules; `/api/rules` creates, edits and deletes them (`apps/web/test/cashflow-rules-check.mjs` checks the page and
  the savings-only setting in a browser at 1440 and 390 px).
- **Accrued interest (D-0030):** a savings account's value can name the part that is interest added up and not
  paid out yet. It counts in the account, the class and net worth; Liquid, the withdrawable cash and the runway
  leave it out; the waterfall takes it as income while it accrues, so the yearly payout is not income again. The
  account page says what is available and what is accrued (paid 31 Dec), the history draws it as a lighter top of
  the column, and the Accounts list and the cash class page add a line. Enter value has an optional field for it
  (`accrued` beside `balance` in the API). `POST /api/values/accrued-notes` (`{"apply": true}`) splits values that
  only say it in their note. `apps/web/test/accrued-check.mjs` checks the pages in a browser at 1440 and 390 px.
- **Fund and ETP prices (D-0034, D-0036):** holdings are valued at trade prices, or at a price entered by hand per
  instrument (`POST /api/instruments/:id/prices`; `GET /api/instruments` lists held instruments with their newest
  price and source). No online fund price provider (D-0036). Holdings rebuilt from trades are also stored on the
  file's last day, so a month's trades show before its month end.
- **P2P loan book (D-0035):** Kameo, FundingPartner and SaveLend imports with a complete history store uninvested cash and
  principal at cost at each month end and on the file's last day, so the P2P pages have balances and a status split.
  Committing an archived import again adds them. The page takes each currency's newest statement and gives each
  currency the book holds its own column, in its own currency, beside the total in kronor (D-0038). Kameo and
  FundingPartner keep each currency's book separate; sent to one account valued by components, each currency's
  total is that currency's part of it.
- **Broker deposits and payouts:** only deposits, withdrawals, dividends and interest, in the base currency, one row per
  day of payouts (eToro listed its trades there, and USD amounts under a SEK label).
- **Speed:** previews and inspections no longer drop the read model, a write rebuilds it in the background straight
  away, and month inputs are indexed once per model (all months' valuations ~3.5 s → ~0.4 s on real-scale data).
  Pages and API JSON are compressed (brotli or gzip) and the built files are served pre-compressed.

## In flight

- Load performance: reloading only the tables a write changed, a stylesheet per page.

## Next

- Close many past months at once ("close everything up to").
- Create and edit a plan in the UI; let the Overview forecast use the built-in assumptions.
- A settings page; a button for the FX backfill; creating an SIE4 owner in the form.
- Remaining audit items: U14 (dates), U17, U18, U20–U22, U25–U28 (defined in
  `research/2026-11-29-ui-audit.md`; the mobile and performance fix list is in
  `research/2026-11-29-mobile-performance.md`).
- Draw negative net worth on the history chart.
- M4: a worker process and API connectors (PSD2 via Enable Banking, exchanges).

## Known gaps

- SaveLend "Forward flow" rows import as other.
- Planning's P2P wind-down is a fixed figure.
- The cash class page does not list transfers in transit.
- Entry tables for tags and the CSV column step use the older styling.
- Fund and ETP prices are trade prices or prices entered by hand (D-0036), and there is no page for entering a price
  yet (API only). The import wizard does not show the holdings, prices and loan-book counts that the API returns.
- A broker account's uninvested cash shows as "Not broken down" unless a cash balance is on record: Avanza and
  Montrose files have no balance column, so the holdings rebuild does not record one.
- eToro positions are not imported as holdings. Newer statements have a Holdings sheet (positions by Position ID,
  units, rate, value in USD, ISIN) at the start of the period and at mid-year snapshots only; between snapshots the
  holdings would need rebuilding from Open Position and Closed Positions rows by Position ID, and leveraged or short
  rows would need their equity worked out.
- P2P loan books have no late principal or maturity bands (no export has them), and SaveLend's principal at cost keeps
  claims sold on or written off. Maturity bands are read from the statement in the reporting currency only.
- A Kameo or FundingPartner account that gets several currencies and is valued as one total counts only the
  latest currency's total in its value (the preview says so). It has to be valued per holding from its opening date
  (`modeFrom` in `PATCH /api/accounts/<id>`; the account form switches from today only), with the archived import
  committed again, or split into one account per currency; nothing converts an existing account by itself.
- A broker account valued by its total has no screen to record positions by hand: they come from an importer.
  Until then its history stays undivided.
- A broker page's "Growth" of the last twelve months takes transfers as money paid in or taken out: a deposit
  that was imported as something else, or not imported, counts as growth.
- The month chart of a P2P page cannot draw a month of negative interest (a write-down): the column is left out
  and the twelve-month total still counts it; the month's detail gives the figure.
- A read-model rebuild after a data change still reloads every table: about 3 s on PGlite at real scale, most of it
  the ~60k movement rows. Next: reload only the tables a write changed (per-table versions).
- A phone hides some columns with no way to show them short of turning it sideways: the 5-year change on the
  Overview (under 521 px), units and price in holdings, share and 12-month change on class pages.
- Touch behaviour is checked in desktop Chrome's phone emulation, not on a device: the on-screen keyboard, the
  iOS focus zoom and the look of the platform fonts on iOS and Android are unverified.
- On a touch screen the Planning rates keep the full keyboard, because the number pad has no minus sign.

- Accrued interest is paid on 31 December as far as the pages know: an account has no setting for another day, and
  no importer reads the accrued part from a statement. It can be entered for a cash account valued by its total,
  not per currency pocket.
- Entering a value, correcting it and then entering the first value again stores nothing (the first row's
  fingerprint exists), so the correction stays in force.

## Hosting target

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare Access, or locally with
`AUTH_MODE=local`. See `docs/self-hosting.md`.
