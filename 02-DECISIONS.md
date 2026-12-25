# Decision log

Append-only. Every material choice gets a `D-NNNN` id, the date, and the reasoning
available at the time. A reversal is a new entry citing the old id.

---

## D-0001 — Research before plan, plan before build (2026-11-26)

The owner asked for a highly solid technical and design plan before any build,
preceded by research into existing projects. Phase order: research → plan →
owner approval → build.

## D-0002 — Two repos from day one (2026-11-26)

The app repo is meant to become public. Personal data must never enter its git
history, because rewriting history before publishing is error-prone. So:
`watchfloor` holds only generic code and docs; `watchfloor-private` holds the
owner's data inventory, instance configuration and backfill material. The
owner's deployment lives in the homelab repo.

## D-0003 — Working codename "Watchfloor" (2026-11-26)

A watch floor is the operations floor of a control/ops centre, matching the
intended big-screen look. Provisional; can be renamed before the first public
push at no cost.

## D-0004 — Plan v2 approved (2026-11-26)

Owner approved `00-PLAN.md` v2: Nuxt 4, Vue, Postgres, Drizzle, ECharts, pg-boss;
milestones M0–M6. Scope additions requested at the same time (projections from
income and spending, drill-downs, cash-flow layer, life milestones) are being
researched and will be folded into the plan as v3.

## D-0005 — Design direction "Grid operator", adjustable (2026-11-26)

Owner accepted the direction and the six asset classes, noting they can be
adjusted later. Feedback: "a bit busy". Revision 2 declutters via progressive
disclosure and adds projections, drill-down pages and milestone markers.

## D-0006 — License AGPL-3.0 (2026-11-26)

Same family as Ghostfolio, Rotki and Firefly III. Anyone running a modified
version as a hosted service must offer its source to its users; personal
self-hosting is unaffected.

## D-0007 — No history start limit (2026-11-26)

The product has no earliest date; history starts wherever evidence exists. For
the owner's instance this is the earliest usable statement per account, not a
fixed year. Supersedes the "Jan 2021" proposal in the private backfill plan.

## D-0008 — Company value at book equity, with full statements (2026-11-26)

Overview counts each company at book equity × ownership. The company page shows
the full balance sheet and P&L monthly, including shareholder contributions
(aktieägartillskott) and accumulated losses, with an equity bridge. How to get
monthly statements out of bookkeeping systems (Accounted/gnubok first, SIE4 as
the generic path) is under research.

## D-0009 — Unofficial access deferred (2026-11-26)

Reverse-engineered APIs (e.g. community broker libraries) and browser
automation are not built before v1; CSV import and manual entry cover those
sources first.

## D-0010 — Month-end timezone and freshness defaults (2026-11-26)

Europe/Stockholm month-end; stale after 45 days for cash, 7 days for listed
holdings; both configurable per instance and account.

## D-0011 — Backups nightly; restore tested at setup and after major upgrades (2026-11-26)

Owner found quarterly restore drills excessive. Nightly encrypted backups stay.
A restore is tested once when the instance is set up (an untested backup is the
most common way backups fail) and again after major upgrades (Postgres major
version, large migrations), not on a calendar.

## D-0012 — GitHub repos after naming (2026-11-26)

Both repos are created as private on GitHub once the name is decided; the app
repo goes public at M6 after scans.

## D-0013 — Name "Watchfloor"; subdomains wf and watchfloor (2026-11-26)

Owner chose Watchfloor over 17 checked alternatives (research/2026-11-26-naming.md):
no notable GitHub, npm or product conflict. The owner's instance gets a short
subdomain (wf) and a descriptive one (watchfloor). A trademark register check
is still due before any logo work. Supersedes the "provisional" note in D-0003.

## D-0014 — English UI only (2026-11-26)

No Swedish translation. Features stay Swedish-first (SIE, PSD2 banks, ISK/KF,
Skatteverket rules) on a country-neutral core. Text is still kept in one place
so a translation could be added later by someone else.

## D-0015 — Wealth-first with a light cash-flow layer (2026-11-26)

Accepted as recommended, on a trial basis: income, a few spending categories,
savings rate, feeding projections. No budgets.

## D-0016 — Own-company money: salary is income; dividends and contribution repayments are not (2026-11-26)

The owner draws salary only for now. Salary from an own company counts as
income. Dividends are excluded from the savings rate by default. Repayment of a
conditional shareholder contribution (villkorat aktieägartillskott) is a return
of capital: it moves value from company equity to personal cash, leaves net
worth unchanged, is not income, and is modelled as a planned event in
projections (with the repayment right shown on the company page).

## D-0017 — Design: darker, calmer, less text; owner picks from variants (2026-11-26)

Revision 2 still felt busy (too much small text) and too blue. Next: three
distinct style variants on neutral near-black with a fading dot-grid background,
fewer and larger elements, details moved into tooltips and drill-downs. The
owner picks one. Hard rule: the UI must not be confusing or complex.

## D-0018 — Design direction: merge of variants B and C (2026-11-27)

Owner verdict on the three variants: B's bento-tile dashboard and minimal,
non-website top bar; C's chart and dot pattern, made subtler; no dots behind
text (A's contrast problem); no website-style navigation (A and C). B's empty
space around big numbers is removed. Guiding image: an operations display that
runs 24/7 in a room of 20+ people. Built as design revision 3 (design/rev3/).

## D-0019 — Milestones plus spending tags, with cost shown on the chart (2026-11-27)

Accepted D16 with a change: a flag alone does not show what something cost.
Tags (e.g. "Motorcycle": licence, gear, bike) can be toggled on the net-worth
chart as a hatched segment of cumulative cost from the first purchase onward,
i.e. what net worth would be without that spending; the milestone flag marks
the start and its tooltip shows the total. Replaces the separate
"investments in yourself" ledger.

## D-0020 — No wall mode; fewer boxes; dot field is a defining feature (2026-11-27)

Owner on revision 3: drop wall mode entirely (the overview itself is the
always-on screen); top bar and status line must not be boxed; the fading
rounded-square dot field from variant C stays as a visible, modern background
feature, calmer only where text sits. Revision 3 had confined the dots to tile
gutters, which in effect removed them: that misread the owner's "a bit too
visible in some places" as "hide it". Built as design revision 4 (design/rev4/).
Supersedes the wall-mode parts of the earlier concept and plan §7.

## D-0021 — Dot blobs that drift slowly; chart full width; detail pages for every asset type (2026-11-27)

Owner on revision 4: the dot grid appears only inside a few soft, fading blobs
that drift very slowly (never fast or strong enough to distract; off under
reduced motion); masks behind text are rounded and intentional, not harsh
rectangles; the Overview chart spans the full width with the big numbers in a
row below (as variant C); every asset type gets a detail view, not just
companies. Revision 5 sets the shared design system; further pages (accounts
list, broker/ISK, crypto, P2P, physical assets, bank/cash, cash flow, planning,
data) are built on it in parallel afterwards.

## D-0022 — Design revision 5 approved; build starts (2026-11-27)

Owner approved the rev5 design language and page set, with one fix: the
Overview KPI numbers at the bottom are far too large. Page features get revised
after a working build exists. Owner wants the build done fast ("within a day"),
using as many parallel subagents as useful (Codex preferred, AGENTS.md).

## D-0023 — Local dev on PGlite, Node 22, rev5 charts ported as Vue SVG components (2026-11-27)

The owner's PC has Node 22 and pnpm 10 but no Docker, so local development and
tests run Postgres through PGlite; real Postgres 17 runs in Docker on the home
server and in CI. The rev5 charts are hand-built SVG with exact styling and
interactions, so the app ports them to Vue components instead of re-creating
them in ECharts (supersedes the ECharts choice in plan §4 for these charts;
ECharts stays an option for heavier charts later).

## D-0024 — Local single-user auth mode; Cloudflare Access optional (2026-11-29)

To make the repository usable by others, `AUTH_MODE=local` joins `cloudflare` and `dev`: one user, no
sign-in in the app, allowed in production, enabled only explicitly (`pnpm local`, `deploy/compose.local.yml`,
or `.env`). It fails closed without `WATCHFLOOR_ORIGINS`, serves only the hosts of those origins (DNS
rebinding) and keeps the Origin check on changes. The port binding (loopback by default), a VPN or SSH
tunnel, or an authenticating reverse proxy is the gate. Cloudflare Access stays the default in Compose and the
documented hardening. A built-in login (passkeys or OIDC, as the architecture research proposed) remains a
later option. Audit and open owner decisions: `research/2026-11-29-public-readiness.md`.

## D-0025 — Readable addresses: account slugs follow the name, old slugs redirect; asset classes at /assets (2026-11-29)

Owner: an id in the path says nothing (`/accounts/<uuid>`), and a class page is an asset, not an account.

- An account lives at `/accounts/<slug>`. The slug is the account's name in lowercase ASCII (å/ä/ö → a/a/o, other
  diacritics folded, words joined by hyphens, at most 60 characters), unique, with `-2`, `-3` on a clash. It is stored
  (`account.slug`, migration 0004, which backfills existing accounts oldest first).
- The slug follows the name. A slug that stayed fixed would keep bookmarks alive but go stale, which is the unclear
  address this decision removes. So a rename gives a new slug, and the old one is kept in `account_slug_alias`: it
  redirects (301) to the new address for good and is never handed to another account. Renaming back takes the old
  slug up again. Bookmarks, links in notes and the browser history therefore survive any number of renames.
- Asset classes live at `/assets/<class>` (`cash`, `brokerage`, `companies`, `p2p`, `physical`, `crypto`, and
  `liabilities`, which is kept under the same rule rather than given a route of its own). `/assets` leads to the
  Accounts list. The class words are reserved: an account named "Crypto" gets `crypto-2`.
- Everything older redirects permanently: `/accounts/<id>`, `/accounts/<class>` and the short `/accounts/bank`,
  `/broker`, `/company`. The API takes a slug or an id wherever it took an id; ids stay the stable key in the database
  and in request bodies.
- The Overview's drill-down uses the same class words in its query (`/?class=brokerage`).

## D-0026 — Backups out of the box: a Compose `backup` service and `pnpm backup` (2026-11-29)

Self-hosters without their own backup system had to schedule `deploy/backup/backup.sh` themselves, and `pnpm local`
had no backup at all.

- **Compose:** an optional `backup` service behind the Compose profile `backup` (on with `COMPOSE_PROFILES=backup`
  and `AGE_RECIPIENTS` in `.env`; `init-env.sh` asks for the public key). A profile rather than an overlay file, so
  it combines with `compose.local.yml` without another `-f`. Its own image (`backup.Dockerfile`: Alpine by digest,
  age, the Postgres 17 client) runs a plain daily sleep loop (`schedule.sh`, `BACKUP_AT`), not cron or supercronic:
  one fewer downloaded binary, and it catches up after a suspended host.
- **No Docker socket.** `backup.sh` gains `DB_ACCESS=libpq`: pg_dump connects to `db` as the schema owner over the
  internal network. Socket access would be root on the host. The cost is that nothing is quiesced: pg_dump reads one
  snapshot and the archive directory is copied after it, which is consistent because the app writes an archive file
  before the row that names it and never deletes one. Image IDs are unknown without Docker access, so the manifest
  records references and `restore-test.sh` falls back to `db.image_ref`.
- **Additive only.** `DB_ACCESS` defaults to `docker`, so `backup.sh` and `restore-test.sh` behave as before for
  existing host-scheduled installs; new variables: `DB_ACCESS`, `DB_IMAGE_REF`, `APP_IMAGE_REF`, `FIFO_DIR`.
- **The service runs as UID 1000**, the web app's user, because archive files are 0600. The sets go to a host folder
  (`deploy/backups`, `WATCHFLOOR_BACKUPS`) so they are easy to copy off the machine.
- **`pnpm local`:** `pnpm backup` refuses while the app has the PGlite directory open (`postmaster.pid`) and holds
  `data/local/backup.lock`, which `pnpm local` honours. It encrypts PGlite's own data-directory dump and a tar of the
  archive with the age CLI and refuses without it, so no unencrypted copy is ever written. `pnpm restore-test`
  checks a set in memory; `pnpm restore` writes into empty folders only. A small tar writer lives in
  `packages/db/src/backup/tar.ts` because external `tar` is unreliable on Windows.
- **Keys stay apart:** the sets never contain `master.key` or `WATCHFLOOR_MASTER_KEY`; the docs say to keep the age
  private key and the master key in a password manager, never on the server or next to the sets.

## D-0027 — Cash flow shows partial months; exports count as complete over their own date span (2026-11-29)

Cash flow showed no spending on a real instance with bank, card and payment-service imports: every month was
"incomplete". Two causes. A closed or not yet opened cash account was required to have a complete statement in
every month, so the accounts closed in a bank switch made every later month incomplete and a savings account
opened recently made every earlier one incomplete. And only PDF bank statements recorded which months they list
completely; no other importer did, so the accounts fed by exports could never be complete.

- **Which accounts a month needs.** Every personal cash account open on some day of the month (its opening and
  closing dates). Previously: only the accounts that had any coverage row, in every month.
- **Complete, partial, unknown.** A month is complete when each of those accounts has a complete statement for it
  (`coverage_interval`). When only some have, the month is **partial**: its spending is what the imported rows
  add up to, shown with the share of accounts covered and the names of the others. When none has, or an amount
  has no FX rate, spending stays unknown (`null`). Partial months count in the twelve-month averages and the
  categories; the page says how many there are. The savings rate of a single month stays suppressed unless the
  month is complete (the engine's rule is unchanged). This supersedes the rule that a month with any gap shows
  no spending at all: hiding the figure entirely hid every month on a real instance. A partial month is still
  never shown as complete or as plainly low spending.
- **Evidence for exports.** An export lists every transaction of the period it was made for, and that period
  holds at least the file's first to last row for every account or currency the file names. So an import counts
  as complete over the whole calendar months between its first and last row. Files of one import whose spans
  overlap are one export (the per-currency files of Wise and Revolut, overlapping yearly files); a gap between
  files that do not overlap stays unknown. Partial months at either end are left out. A running balance that does
  not follow, or a history the parser itself finds incomplete, means rows are missing, and then nothing is
  claimed. PDF bank statements keep using their printed period. This assumes that the files of one import were
  exported together, as the import guides ask.
- **Imports from before.** `POST /api/imports/archive/coverage` runs each archived named import's parser again
  with its stored mapping and lists the complete months it finds; with `{"apply": true}` it records them.
  Nothing else is imported again.

## D-0028 — Touch: 44 px controls, the menu stays, chart detail docked, the background starts still (2026-11-29)

From the mobile audit of 29 Nov (929 of 1 004 controls under 44 px at 390 px; fields that make an iPhone zoom; two
width ranges that overlapped). The rules, so later pages follow them:

- **Size follows the pointer, not the width.** Under `pointer: coarse` every control is at least 44 px (`--tap`) in
  its smaller dimension and every field has 16 px text. A mouse keeps the dense layout at any width. A control that
  is drawn smaller (the round buttons of the top bar, a trail link, a chip) keeps its drawn size inside a box of
  that size; boxes of two controls never overlap. Where rows are too close for that and taller rows would cost more
  than they give, the control is dropped on touch instead: the class names in the Overview's change table are plain
  text there, and the chart and the allocation pick a class.
- **Top bar.** One row while both sides fit beside a centred menu; two rows up to 860 px. In two rows the menu row
  stays at the top while the page scrolls (not on a screen under 520 px high) and the brand row scrolls away.
- **History head.** Below 660 px (760 px on touch) it is laid out in rows, with the forecast switch and the ranges
  directly above the plot in both the normal and the drill-down state.
- **Chart detail on touch.** A tap selects a month; its detail is docked across the edge of the screen that is
  farther from the plot and stays there while a sideways drag walks the months. Up and down scrolls the page and
  dismisses it. The two company charts have the same detail.
- **Background.** Refines D-0021: the clouds drift by default only on a screen with a mouse. On a phone or a touch
  screen the field starts still (it costs about 12 composited frames a second and six screen-sized layers when
  moving) and the switch in the top bar turns the motion on. Reduced motion leaves no animation and no layer.
- **Text and fonts.** Nothing that carries information is under 12 px; the unit after a figure may be 11 px. The
  font stacks name the Windows faces first and then each platform's own (San Francisco, Roboto).
- Rates on Planning can be negative, so they keep the full keyboard on touch; amounts get the number pad.

## D-0029 — A class splits into its accounts; cash is said only on evidence (2026-11-29)

Owner: picking Companies on the Overview should split the columns into the companies, and likewise every class into
the accounts it is made of. And a broker account listed "Cash" that was not cash.

- **Class, then account.** The Overview's drill-down has two levels in one chart: all classes, then one class stacked
  by its accounts. The second level uses the class page's series (the six largest accounts, then "Other accounts", in
  shades of the class colour), so the Overview and the class page show the same thing in the same colours. A column
  keeps the class's value for the month, which for a closed month is the published figure: accounts that add up to
  more are scaled to fit, and what they leave is "Not split by account" rather than spread over them.
- **A segment leads on.** At the first level a segment shows its class alone; at the second it opens its account's
  page, as does its name in the key under the chart. "All classes", Escape and Back lead back. The forecast is not
  split: it is planned per class.
- **The accounts are asked for when needed** (`/api/assets/<class>/history`), not sent with every Overview.
- **Cash only on evidence.** What an account's value exceeds its holdings by is called cash only as far as a cash
  balance on record says so: the pockets of an account valued by its parts, or, on an account valued by its total, a
  pocket balance at least as new as the positions it stands next to. Anything else is "Not broken down", in the
  table and in the chart, with a line saying what it holds (price changes since the prices used, and any cash). A
  residual is never given a name that claims more than is known; "No breakdown" for months without holdings is the
  same thing and takes the same name.
- **Prices are dated.** A holdings table says which prices it uses and from when ("At last trade prices, Aug–Oct
  2026"); a price from before the month in progress carries its day.

## D-0030 — Accrued interest: inside the value, apart from what can be withdrawn (2026-11-29)

Owner: an account page said a savings account held an amount "like it's on the account", when all of it was interest
the bank had added up and not paid out. It must count in the account, the class and net worth, and the pages must say
that it cannot be taken out yet. Swedish savings accounts add interest up daily and credit it once a year, usually
on 31 December.

- **Model: one field on the value.** An observation's amount stays the whole value, and `observation.accrued`
  (migration 0005) names the part of it that is accrued and not paid out. Rejected: a pocket or component kind
  (an account is valued by its total or by its parts, never both, so every savings account would have to change
  mode) and storing the withdrawable balance with the accrued part beside it (every reader of an amount that
  forgot to add the two would undercount; with "of which" a reader that ignores the field is still right about the
  total). The field is allowed on account totals and pockets with an amount, never on positions.
- **Totals do not move.** The account value, the class total and net worth include the accrued part. The engine
  reports it apart per component, currency, account and month (`accrued`, present only when there is some, so
  revisions closed before the field replay to the same hash, and the policy version is unchanged).
- **Liquid leaves it out.** The Overview's liquid figure, the cash a runway rests on and the liquid assets the
  built-in plan allocates by are less the accrued part. The projection starts from the whole of net worth.
- **Income as it accrues.** In the net-worth waterfall the change of an account's accrued part is
  `incomeAndPriceChange`. The payout is an interest movement on the same line, and the accrued part falls by what
  was paid, so the month's line is what that month earned: the payout is a reclassification from accrued to
  balance, never income twice. Before, the monthly accrual of a cash account was `unexplained` and the payout
  month carried the whole year. Cash flow stays on what moved: it counts the interest once, when it is paid.
- **Entering it.** `POST /api/accounts/:id/values` takes `accrued` beside `balance` on a cash account valued by
  its total: `balance` is what can be withdrawn, the value is the two together. Without `accrued` the request, the
  stored row and its fingerprint are what they were. Not offered yet: per pocket, and on other classes.
- **Pages.** The account page keeps the value as its figure and says under it what is available and what is
  accrued interest, with the day it is paid; its history draws the accrued part as a lighter top of the column
  (at least a few pixels, so a small part still shows) with both figures in the month's detail. The Accounts list
  and the cash class page add a line under a value that includes accrued interest.
- **Payout day.** 31 December of the value's year, an assumption stated on the page. An account whose bank pays
  on another day has no setting for it yet.
- **Values from before.** `POST /api/values/accrued-notes` finds account totals whose note says "incl. accrued
  interest Y" and, with `{"apply": true}`, stores each again with the accrued part named: same amount, date and
  source, as a revision of the original. A value is skipped, with the reason, when the note's balance differs from
  the stored value, the accrued part is not within it, the account is not cash, or a later value replaced it.
  Closed months keep their revisions: no total changes.

## D-0031 — An export counts over the period it states, months without rows included (2026-11-30)

Refines D-0027. On a real instance quiet accounts (a card account unused for a year and a half, a payment service
used now and then) stayed uncovered for months their exports listed: an export covered only the months between its
first and last row, so a month without rows never counted, though the export said it had none.

- **The stated period.** Where an export states the period it was made for, every whole calendar month of it counts
  as complete, also months without rows. The evidence, per format, is in `docs/importers/README.md` ("Complete
  months"): two dates in the file name (Revolut, Avanza, Wise, SaveLend, and any export whose name carries its range),
  the year of a PayPal yearly activity report (`Aktivitetsrapport_<year>`), eToro's account summary (start and end
  date), and for PDF bank statements their printed period cut at the print or closing-balance date (unchanged).
  Exports that state no period (Kameo, FundingPartner, Montrose, a renamed file) keep their rows' own span.
- **Guards.** A stated period is cut at the day before the import (an export cannot list what had not happened yet;
  an archived import uses the day it was first committed). It is ignored when the file has rows more than a week
  outside it: then the name does not describe the file. A running balance that does not follow, or a history the
  parser finds incomplete, still means nothing is claimed.
- **A file without rows** names no account, so its period counts for the import's only account, when the import has
  just one (a header-only yearly report or currency file next to files with rows). With more than one it counts for
  none. Spans of one import that overlap or meet are joined; a gap stays unknown.
- **Imports from before.** `POST /api/imports/archive/coverage` keeps the archived file names, so re-applying it
  records the stated periods of earlier imports. The trust is in the export's own name: a file renamed to a wrong
  period, or a yearly report downloaded long before it was imported, would claim too much.

## D-0032 — A cash account can be "savings only": no month waits for its statement (2026-11-30)

A savings account that holds money and only ever moves it to and from own accounts cannot pay for anything, yet D-0027
made every month it was open partial until it had a statement. Some such accounts have no export at all (only
month-end values, or an interest figure not yet credited).

- **A setting, not inferred.** A cash account has `savings_only` (default off), set in the account form as
  "Payments: Used for payments / Savings only". A savings-only account is not among the accounts a month needs for
  its spending to be complete; rows it does have still count. Only a cash account can have it, and it is turned off
  when the account moves to another class.
- **Why not from the evidence.** The alternative, "no movements and a month-end value unchanged apart from interest",
  needs to know there were no movements, which is exactly what a missing statement leaves open, and an unchanged
  balance does not rule out a payment met by a deposit in the same month. The owner knows what an account is used
  for; the setting says it once and is visible.
- **P2P and broker accounts** are outside the cash-flow boundary already: only accounts of the cash class count
  (`flows.ts`), so they never make a month partial. A test holds it.

## D-0033 — Own categorisation rules live in the instance's database (2026-11-30)

About two thirds of a real instance's spending was "Unclassified": payments to people and small shops that a public,
generic rule list (`spending-rules.json`) must never name.

- **Where.** In the instance's `rule` table, never in the repository. A rule is words to match → a spending
  category, or a flow that takes the movement out of spending (own transfer, tax, income). The words are matched like
  the built-in patterns: the movement's description and counterparty folded to lower-case ASCII words, whole words in
  order, `*` for letters or digits inside a word (a lone `*` for a word such as an invoice number).
- **Order.** Own rules are tried before the built-in ones, in the order they were made (their `priority`), so an own
  rule can also correct a built-in category for one shop.
- **On read.** As for the built-in rules, imported rows (classification `import`, not in a transfer group) are
  classified when the read model is built, so a rule reaches rows stored before it and a deleted rule leaves nothing
  behind. Rows set by hand, by a transfer link, or by a rule when they were stored are left alone.
- **API and page.** `GET/POST /api/rules`, `PATCH/DELETE /api/rules/:id`. The Cash flow page lists the window's
  unclassified imported texts, the most frequent first, grouped with numbers as `*`, each with a way to make a rule
  from it, and the rules with how many movements each decides.

## D-0034 — Fund and ETP prices: entered by hand, or from a provider the owner turns on (2026-11-30)

Broker holdings imported from trades were valued at their last trade price, and no provider priced funds or ETPs by
ISIN. Research (`research/2026-11-30-fund-prices.md`): keyless data exists for Swedish funds and Nordic ETPs, but no
free source is both official and licensed for automated use.

- **By hand, always.** `POST /api/instruments/:id/prices` (`{ date, price, currency? }`) stores a price with provider
  `manual`, in the instrument's own currency, dated no later than today. A second price for the same day is a
  correction (a new row; the newest recorded wins); the same figure again stores nothing. `GET /api/instruments`
  lists the instruments a position names, with the newest price and its source.
- **Providers are opt-in.** `WATCHFLOOR_PRICE_PROVIDERS` names them in the order they are asked; empty (the default)
  calls nothing. Built in: `dnb-am`, a fund company's own daily NAV file (its terms allow private use), and `avanza`,
  the unofficial JSON Avanza's pages load (no terms found, may change without notice: the owner decides). Not built
  in: Morningstar and Nasdaq (terms forbid automated capture), Yahoo (forbidden, and a currency bug), Nordnet and
  justETF (forbidden).
- **What is stored.** For each instrument a position row holds with a quantity and whose symbol is an ISIN, the
  first provider that answers gives daily prices from the month it was first held to today (or the month it was last
  held); the last price of each month is stored with that provider. A price in another currency than the
  instrument's is not used. `POST /api/jobs/price-backfill` and `/price-refresh` run it; the daily scheduler runs the
  refresh after the FX refresh when a provider is on. Idempotent per instrument, unit, provider and date.
- **Valuation is unchanged.** The engine takes the newest price on or before a month end, whatever its source, so a
  trade price stays the fallback for months no provider covers. The holdings table already says "At prices from …"
  when a price is not a trade price.
- **Holdings on the file's last day.** Positions rebuilt from trades were stored at month ends only, and a month end
  after the import date was dropped, so a month's trades never showed until a file from the next month came. The
  same holdings are now also stored on the file's last day.

## D-0035 — P2P loan book from the platform's own export (2026-11-30)

P2P pages had no balances, maturity or status: no loan-book statements existed, only values.

- **From complete histories only.** Kameo, FundingPartner and SaveLend exports that start at the first deposit give,
  per account and currency, uninvested cash and outstanding principal at cost at every month end and on the file's
  last day, stored as `loan_book_statement` rows with no impairment. A statement already stored for the account, day
  and currency is kept, so committing an archived import again only adds missing ones.
- **What the files cannot say** is left empty: late principal and maturity bands (no file has them) and write-offs.
  SaveLend's export does not say which claims were sold on (`Forward flow`) or written off, so their principal stays
  in the principal at cost; the platform's own figures can be lower.
- **A cent below zero.** A platform that rounds each repayment's principal split can leave cash or principal a few
  hundredths below zero in a complete history; the dip is taken from the other figure, so the book's total stays.
- **The page** takes each account's newest statement per currency (an export's last day differs between its
  currencies) and sums the accounts per currency.

## D-0036 — No online fund and ETP price providers (2026-11-30)

Supersedes the provider part of D-0034 ("Providers are opt-in" and "What is stored"). The owner's view: an account's
value comes from its statements and month-end totals, and what matters is how much was added in a month against what
is gain or loss; holdings only break that value down. Two unofficial providers and a job to keep them running are
more than that needs.

- **Removed:** the `dnb-am` and `avanza` clients in `packages/market`, `WATCHFLOOR_PRICE_PROVIDERS`, and
  `POST /api/jobs/price-backfill`, `/price-refresh` and their daily scheduled run. Nothing calls a fund or ETP price
  source on the internet.
- **Kept from D-0034:** prices entered by hand (`POST /api/instruments/:id/prices`, `GET /api/instruments`), trade
  prices as the valuation of holdings (the newest price on or before a month end, whatever its source), and holdings
  on the file's last day.
- **Unchanged:** the Kraken crypto prices and the Riksbank/ECB FX jobs.
- `research/2026-11-30-fund-prices.md` stays as history, marked not adopted. Prices a provider already stored in an
  instance stay in its `price` table and are still used; nothing new is added.

## D-0037 — Account pages show what is known: no tables of zeros, marks that tell months apart, a named remainder (2026-11-30)

Owner, after looking at the account pages of a real instance: a broker chart's key said only "Not closed" (every
column was drawn that way, because no month was closed yet); a table of deposits and payouts listed rows of 0;
"Not broken down" read oddly; P2P pages showed balances, maturity, status and recovery that were all 0 where no
loan-book statement existed; a bank page had one small box beside a blank column.

- **A section needs data.** A section is on an account page only when something is on record for it. No table
  whose figures are all 0, no heading over nothing, no "0" for a figure that is unknown: the cost of a coin
  without a purchase on record is left out, not shown as 0. A side column that would hold one small thing is left
  out and the chart takes the width; an emptied or closed account is its history. The exception is a call to
  act where the account is live and data is missing (no holdings recorded, no statement imported).
- **P2P.** Every P2P page has the value history, the interest of the last twelve months and money in and out.
  Balances by currency, maturity and status come from a loan-book statement, recovery from a default event; each
  is there only then. A book built from a platform's export (D-0035) states cash and principal and nothing of
  what is late or impaired: it gets no impairment row, no "Overdue" and no status of zeros. With a loan book the interest chart leads (as before) and the value history follows; without
  one the value history leads and the figure is called "Value", not "Book value".
- **Bank.** The side column sums the account up: interest paid this year, accrued interest with its payout day
  (D-0030), the value twelve months ago and the change, the months its statements cover with a count of the months
  they miss (D-0027), and the day of the latest value. Under it: what is held per currency when there are several
  (one currency in kronor is the figure at the top), and money in and out month by month for twelve months. A loan
  has the same with "Borrowed" and "Paid". In one column (up to 960 px) the summary comes before the transactions
  and the months after.
- **Broker.** The side tile sums up the last twelve months as one sum: the value then, paid in, taken out, growth,
  the value now. Growth is said only when the account has movements on record; else the line is "Change". Money in
  and out, on a broker and on a P2P page, lists deposits, withdrawals, dividends and interest in the reporting
  currency at the rate of their day, the payouts of one day as one row. Trades, corporate actions and fees are
  not money in or out and are not listed. A deposit, withdrawal or payout with a zero amount is never listed
  either, and one line says how many there are, so a missing amount in the data stays visible.
- **Marking months.** Refines "months that are not closed show as provisional" for account charts. A column is
  drawn apart (faint, with a dashed outline, the look Cash flow uses) only when that tells months apart: the month
  in progress always, since its value is not a month-end yet; a finished month that is not closed, when closed
  months are on screen too. Where nothing on screen is closed, every month is equally provisional and marking all
  of them says nothing, so only the month in progress is marked. The key has an entry only for what is drawn:
  "Month in progress" or "Not closed yet", and none when no such column can be seen. A month's detail says
  "In progress", "Not closed", "Closed" or "Backfilled".
- **The remainder has a name.** Refines D-0029, which called it "Not broken down". What an account's value exceeds
  its holdings at their prices and its known cash by is "Price change and cash", or "Price change" where a cash
  balance is on record. That says what it holds and still never calls it cash alone. It is not a holding: in the
  table it is a quiet row under the holdings, above the total, with a sign, as the step from what they add up to
  to the account's value; in the chart it is an outlined segment. A month known only by its total (no holdings on
  record for it, or one without a price) is a different thing and is called "Total only".
- **Demo.** The seed has an account for each case: a P2P account followed by its value alone (carved out of the
  P2P class, so the class totals are unchanged), a broker account without holdings whose export has rows that move
  nothing, and the savings account with accrued interest.

## D-0038 — One rule for marking months on every chart; a loan book in each of its currencies (2026-11-30)

Owner, after the account pages of D-0037 were live on an instance where no month is closed yet: the P2P pages still
said "Not closed" everywhere, a Kameo and a FundingPartner page read as if everything were in kronor though part of
the book is in NOK, and the note under the Cash flow chart ("None of these 12 months is closed yet…") read as an alarm.

- **Marking months, everywhere.** Extends the rule of D-0037 from account charts to every chart of months: class
  pages, the Overview (all classes and one class split by account) and Cash flow, through the same `monthMarks`.
  The rule also covers the word in a month's detail, which D-0037 left as "Not closed" on every unclosed month: a
  finished month says "Not closed" only when closed months are on screen too. Where nothing on screen is closed it
  carries no word; the month in progress says "In progress". The Overview's "Open" is gone.
- **Cash flow** holds finished months only, so it has no month in progress. With nothing closed no column is drawn
  apart and the key has no entry for it; next to closed months the others are dashed and the key says "Not closed
  yet". The note under the chart is one quiet line when none of the months is closed ("The figures are provisional
  until their months are closed", with the way to close one), since that is how every instance starts. When some
  are closed and some not it stays a count, because then it tells months apart. The "Provisional" tag by the
  savings rate and the note on partial months (D-0027) are unchanged.
- **Balances per currency.** A P2P page's balances have one column per currency its loan book holds something in,
  each in its own currency: the reporting currency first, then by code, then the total in the reporting currency.
  The head gives the rate of each other currency. A currency whose statement is all zeros has no column; a book in
  the reporting currency alone is one column. Refines D-0035, whose page had columns for SEK and EUR only and
  counted any other currency in the total alone. Maturity bands and the status split stay in the reporting currency.
- **Several currencies in one account.** Kameo and FundingPartner state one total per currency, and each loan
  book stays in its own currency from the file to the page. An account valued as one total has room for one
  currency's total, so with two mapped to it only the latest counted in the account's value. Now, on an account
  valued by components, each currency's total is stored as that currency's part (a pocket) and counted at its own
  rate each month; on an account valued as one total the preview says that only one currency would count, and what
  to do (value it by components, or map each currency to its own account).
- **Wise file names.** Refines D-0031. The per-currency files inside Wise's yearly zip are named
  `statement_<balance id>_<currency>_<from>_<to>`. The id was read as a third date, so the name stated nothing and
  a quiet balance was covered only for the whole months between its first and last row. Eight digits in a row are
  a date only when they are one, and next to two dates written with dashes a run of digits is an id.
- **Demo.** The demo P2P loan book is lent out in kronor, EUR and NOK.

## D-0039 — One running copy per data folder, by a lock the operating system holds (2026-12-25)

Two copies of `pnpm local` on one data folder (a forgotten terminal, a second port) both answered, and the changes
of one were gone after a restart: PGlite does not lock its directory. The first copy to stop also removed
`postmaster.pid`, so `pnpm backup` ran beside the other.

- **Who takes it:** whatever opens a PGlite directory on disk: `createClient` (the app, the demo, the seed),
  `pnpm backup` and `pnpm restore`. A second one is refused with the process that has the folder, and the app exits
  instead of staying up without a database. `scripts/start.mjs` looks before it builds or starts anything. This
  replaces `data/local/backup.lock` of D-0026; a file left from it means nothing.
- **An OS lock, not a file with a process number.** The lock is an open SQLite transaction on `<directory>.lock`
  (`packages/db/src/data-lock.mjs`), because Node has SQLite built in from 22.13 and no file locks. It ends when the
  process ends, also after `kill -9` or a power cut, so there is no stale lock to judge, no reused process number to
  misread and no leftover to remove. Deleting the lock file while the app runs lets a second copy in. `<directory>.owner` only names the holder in the message.
- **Beside the directory, not in it:** PGlite's dump would copy a file inside it, and closing any handle on a locked
  file ends a POSIX lock.
- **Where no lock can be made** (a parent folder that is not writable, a network drive without locks) the app warns
  and starts, as it did before. SQLite reports a drive that refuses every lock as "busy", so a second, new file
  tells that apart from another copy.
- **A port that is taken** ends the start before the database is opened; before, the second copy stayed up with it open.
- **Not covered:** a copy from before this change that is still running does not hold the lock. On the first start
  with the new version, a `postmaster.pid` in the folder gives a warning about it.
