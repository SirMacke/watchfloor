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
