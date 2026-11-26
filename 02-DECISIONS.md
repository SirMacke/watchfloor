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
