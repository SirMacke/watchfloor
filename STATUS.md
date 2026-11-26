# Status

**Phase:** Research (started 2026-11-26). No code yet. Build starts only after the
owner approves `00-PLAN.md`.

## Done

- Repo skeleton, agent rules (`AGENTS.md`), decision log (`02-DECISIONS.md`).
- Private companion repo `watchfloor-private` created (local only).
- Draft plan reviewed against the research and backfill evidence. See `research/2026-11-26-plan-review.md`.

## In flight (2026-11-26)

Research reports land in `research/` (public-safe) or
`watchfloor-private/research/` (anything about the owner's real data):

| Topic | Output |
|---|---|
| Existing open-source and commercial wealth trackers: features, data models, gaps | `research/2026-11-26-prior-art.md` |
| Data sources and APIs per institution type, open banking in Sweden | `research/2026-11-26-data-sources.md` |
| Tech stack, architecture, connector design, security model | `research/2026-11-26-architecture-security.md` |
| Planning and forecasting features, Swedish tax and account types | `research/2026-11-26-planning-domain.md` |
| Control-room design concept and dashboard mockup (synthetic data) | `design/` |
| Owner's existing data (old sheet, mining-rig records, company books) | `watchfloor-private/research/2026-11-26-data-inventory.md` |

## Next

1. Consolidate research into `00-PLAN.md` (technical + design plan).
2. Owner reviews and decides open questions.
3. Then: build phase plan, and later the homelab deploy (new stack in the
   homelab repo, Cloudflare Zero Trust hostname under the owner's domain).

## Hosting target (generic)

Docker Compose on a home NAS, behind a Cloudflare Tunnel with Cloudflare Access.
The owner's specific deployment is documented in the homelab repo, not here.
