# Status

**Phase:** Plan v3 (2026-11-26). Plan v2 approved (D-0004) with scope additions
requested: projections from income and spending, drill-down pages (holdings
inside an account, company balance sheet and P&L), a cash-flow layer, life
milestones. These are being researched and designed, then folded into
`00-PLAN.md` v3. No code yet; M0 starts after v3 and the name decision.

## Done

- Repo skeleton, agent rules (`AGENTS.md`), decision log (`02-DECISIONS.md`,
  D-0001 to D-0012).
- Private companion repo `watchfloor-private` (local only): owner data inventory
  and backfill/connector map.
- Research (`research/`): prior art, data sources, architecture and security,
  planning domain, plan review.
- Design concept "Grid operator" v1 with mockup and renders (`design/`).
- `00-PLAN.md` v2 approved.
- Income, spending, projections and life milestones researched in [the cash-flow report](research/2026-11-26-cashflow-projections.md).

## In flight (2026-11-26)

| Topic | Output |
|---|---|
| Name and subdomain candidates, GitHub/npm conflict check | `research/2026-11-26-naming.md` |
| Company books export: Accounted/gnubok API, SIE4 generic path, statement presentation | `research/2026-11-26-company-books.md` + private instance notes |
| Design revision 2: calmer Overview, projections on the chart, milestones, account/company/cash-flow/planning mockups | `design/` |

## Open decisions (owner)

| # | Decision | Recommendation |
|---|---|---|
| D3 | Product name and subdomain(s) | Pending naming research |
| D13 | Country focus | Swedish-first features (SIE, BankID/PSD2 banks, ISK/KF, Skatteverket rules) on a country-neutral core; English UI with Swedish translation from the start |
| D14 | Wealth vs whole personal finance | Wealth-first with a cash-flow layer (income, spending by a few categories, savings rate) that feeds projections; no envelope budgeting. Confirm after research |

## Next

1. Fold research and design revision 2 into `00-PLAN.md` v3.
2. Owner decides D3, D13, D14; create private GitHub repos (D-0012).
3. M0 task breakdown and build.

## Hosting target (generic)

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare
Access. The owner's deployment is documented in the owner's infrastructure repo.
