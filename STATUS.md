# Status

**Phase:** Plan v3 ready for owner sign-off (2026-11-26). Plan v2 approved
(D-0004); v3 adds the cash-flow layer, company statements, drill-downs,
projections and life milestones (`00-PLAN.md` §15) and design revision 2
(`design/`). No code yet. M0 starts after the decisions below.

## Done

- Agent rules (`AGENTS.md`), decision log (`02-DECISIONS.md`, D-0001 to D-0012).
- Private companion repo `watchfloor-private` (local only): data inventory,
  backfill/connector map, company-books instance notes.
- Research (`research/`): prior art, data sources, architecture and security,
  planning domain, plan review, naming, company books, cash flow and
  projections.
- Design revision 2: calmer Overview with projection and milestones; account,
  company, cash-flow and planning mockups (`design/`, sources in `design/src/`,
  build with `node design/build.mjs`).
- `00-PLAN.md` v3.

## Open decisions (owner)

| # | Decision | Recommendation |
|---|---|---|
| D3 | Name and subdomains | Keep **Watchfloor** (no notable GitHub/npm/product conflict). Short `wf` plus descriptive `watchfloor` subdomain. Trademark register check before logo work |
| D13 | Country focus | Swedish-first features on a country-neutral core; English UI with Swedish translation from the start |
| D14 | Wealth vs whole personal finance | Wealth-first with a light cash-flow layer (income, ~6 spending categories, savings rate) feeding projections; no budgets |
| D15 | Design revision 2 defaults: (a) 5 nav destinations, (b) projection on by default, 24 months at 5Y, (c) own-company dividends excluded from savings rate by default, (d) projected columns in muted class hues, (e) milestone labels shown in the lane | Yes to all |

## Next

1. Owner answers D3, D13–D15 and signs off plan v3.
2. Create both repos as private on GitHub (D-0012) under the chosen name.
3. M0 task breakdown into parallel agent tasks, then build.

## Owner actions (when the milestone needs them)

- M2 backfill: authorise the Gmail connector (Tradera sale emails); export
  histories listed in the private backfill plan.
- M4: create a read-only Accounted API key (the current MCP key can write),
  register Enable Banking, create read-only exchange keys.

## Hosting target (generic)

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare
Access. The owner's deployment is documented in the owner's infrastructure repo.
