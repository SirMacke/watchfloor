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

## D-0028 — A class splits into its accounts; cash is said only on evidence (2026-11-29)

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
