# Agent instructions — Watchfloor

Read this file, then `STATUS.md`, before doing anything. `CLAUDE.md` points here.

## What this is

Watchfloor (working codename, see `02-DECISIONS.md`) is a self-hosted personal
wealth overview and financial planning app: monthly net-worth history across
banks, brokers, crypto, P2P lending, wholly-owned companies and physical assets,
shown as a "control room" big-screen dashboard. It is built to be published as
a **public GitHub repo**, so everything here must be generic and safe to show.

## Rule 1: this repo is public-safe, always

The repo will become public. Git history is forever, so nothing personal is ever
committed here, not even temporarily:

- No real names of the owner, account numbers, balances, wallet addresses,
  org numbers, emails, API keys, screenshots of real data, or real exports.
- Institutions may be named generically as supported connectors ("Avanza
  connector"), never as "the owner's Avanza account holds X".
- Fixtures and demo data are synthetic and clearly fake.
- No password-shaped literals anywhere, not even throwaway CI or test values
  (GitGuardian scans every push and alerts the owner). Generate them at run time
  (`openssl rand`) or use passwordless ephemeral services.
- Personal context (data inventory, instance config, backfill files, deployment
  notes that identify the owner) lives in the private companion repo
  `watchfloor-private` (local path `E:\dev\watchfloor-private` on the owner's
  PC). Link to it by name only.
- Deployment of the owner's instance is documented in the owner's homelab repo,
  not here. This repo documents deployment generically (Docker Compose example).

If unsure whether something is personal, put it in the private repo.

## Rule 2: keep the handoff current

Any agent must be able to pick up at any moment:

- `STATUS.md` — live state: phase, what is done, what is in flight, next steps,
  open decisions. Update it at the end of every work session.
- `00-PLAN.md` — the technical and design plan (once written).
- `02-DECISIONS.md` — append-only decision log, `D-NNNN` ids, never renumbered.
  A reversal is a new entry that cites the old one.
- `research/` — dated research reports with source URLs.
- `design/` — design concepts and mockups (synthetic data only).

## Delegation (owner preference, 2026-11-26)

- Split work into parallel subagents where pieces are independent.
- Provider choice follows the owner's current usage budget and changes over
  time. As of 2026-11-27: use Claude subagents (Opus for engineering, Fable
  for design-heavy work); do not use Codex until the owner says otherwise.
  (Earlier on 2026-11-26 the preference was Codex.)
- Every subagent brief points at this file and `STATUS.md` and names the exact
  files it may write. The orchestrating agent commits.

## Working conventions

- Phase gates: research → plan → owner approval → build. Do not start building
  before the plan is approved (see `STATUS.md`).
- Commit docs as you go with clear messages. Never force-push.
- Commit attribution follows the harness instructions.
