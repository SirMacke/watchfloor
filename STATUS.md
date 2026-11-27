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

Repos (both private until M6): `github.com/SirMacke/watchfloor`,
`github.com/SirMacke/watchfloor-private`.

Decided since: name Watchfloor (D-0013), English only (D-0014), wealth-first
with cash-flow layer (D-0015), own-company money rules (D-0016), darker/calmer
design picked from variants (D-0017), merge of B and C (D-0018),
milestones plus spending tags with cost on the chart (D-0019).

## In flight (2026-11-27)

Design revision 5 (`design/rev5/`, D-0021): drifting dot blobs, rounded text
masks, full-width chart with KPI row below, five-item nav. Codex Sol. When it
lands: parallel Codex agents build the remaining pages on rev5 (accounts list,
broker/ISK, crypto, P2P, physical assets, bank/cash, cash flow, planning, data).
Earlier revisions (`design/rev3/`, `design/rev4/`, `design/variants/`) are kept
as history.

## Open decisions (owner)

| # | Decision | Recommendation |
|---|---|---|
| D15 | Approve revision 5 plus the remaining pages as the design system for M0 | After screenshots |

## Next

1. Owner approves the design (D15); fold it into `design/concept.md` and plan §7.
2. M0 task breakdown into parallel Codex tasks, then build.

## Owner actions (when the milestone needs them)

- M2 backfill: authorise the Gmail connector (Tradera sale emails); export
  histories listed in the private backfill plan.
- M4: create a read-only Accounted API key (the current MCP key can write),
  register Enable Banking, create read-only exchange keys.

## Hosting target (generic)

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare
Access. The owner's deployment is documented in the owner's infrastructure repo.
