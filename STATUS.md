# Status

**Phase:** Plan review (2026-11-26). Research and design concept done; plan v2
drafted and adversarially reviewed. No code yet. Build (M0) starts only after
the owner approves `00-PLAN.md` and answers the open decisions below.

## Done

- Repo skeleton, agent rules (`AGENTS.md`), decision log (`02-DECISIONS.md`).
- Private companion repo `watchfloor-private` (local only): owner data inventory
  and backfill/connector map.
- Research (`research/`): prior art, data sources, architecture and security,
  planning domain, plan review.
- Design concept "Grid operator" with mockup and renders (`design/`).
- `00-PLAN.md` v2: resolves all 13 review findings (§14).

## Open decisions (owner)

Answers go into `02-DECISIONS.md` as new `D-NNNN` entries.

| # | Decision | Recommendation |
|---|---|---|
| D1 | Approve plan v2 (stack Nuxt 4 + Postgres + Drizzle + ECharts + pg-boss; milestones M0–M6) | Yes |
| D2 | Design direction "Grid operator" and the six asset classes as drawn | Yes; split brokerage only on the Accounts page |
| D3 | Name: keep "Watchfloor"? Public hostname for the owner's instance | Keep; hostname chosen in the private repo |
| D4 | License | AGPL-3.0 (as Ghostfolio, Rotki, Firefly III) |
| D5 | History start month | Jan 2021 for the owner instance |
| D6 | Company value on the Overview | Book equity × ownership, labelled; other bases as separate figures |
| D7 | Unofficial/scraping access (e.g. broker libraries, browser collectors) | Not before v1; CSV and manual first, opt-in later |
| D8 | GitHub: create both repos as **private** now for backup, publish the app repo only at M6 after scans | Yes |
| D9 | Month-end timezone and default freshness limits (Europe/Stockholm; 45 d cash, 7 d listed) | Yes |
| D10 | Recovery targets for the owner instance (nightly backup, restore drill each quarter) | Yes |

## Next

1. Owner answers D1–D10.
2. Design follow-ups (plan §7) and M0 task breakdown into parallel agent tasks.
3. M0 build. Owner-side prep in the private repo's "Owner actions" list.

## Hosting target (generic)

Docker Compose on a home server, behind a Cloudflare Tunnel with Cloudflare
Access. The owner's deployment is documented in the owner's infrastructure repo.
