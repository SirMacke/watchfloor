# Agent instructions — Watchfloor

Read this file, then `STATUS.md`, before doing anything. `CLAUDE.md` points here.

## What this is

Watchfloor is a self-hosted personal wealth overview and financial planning app: monthly net-worth history
across banks, brokers, crypto, P2P lending, wholly-owned companies and physical assets, shown as a
"control room" dashboard. The repository is public, so everything here must be generic and safe to show.

## Rule 1: this repo is public-safe, always

Git history is forever, so nothing personal is ever committed here, not even temporarily:

- No real names, account numbers, balances, wallet addresses, org numbers, emails, API keys, screenshots of
  real data, or real exports.
- Institutions may be named as supported importers or connectors ("Avanza importer"), never as someone's
  account ("the owner's Avanza account holds X").
- Fixtures, demo data and screenshots are synthetic and clearly fake.
- No password-shaped literals anywhere, not even throwaway CI or test values (secret scanners run on every
  push). Generate them at run time (`openssl rand`) or use passwordless ephemeral services.
- Notes about a particular instance (its data, configuration, backfill or deployment) belong with that
  instance's owner, outside this repo. This repo documents deployment generically.

If unsure whether something is personal, leave it out.

## Rule 2: keep the handoff current

Any agent must be able to pick up at any moment:

- `STATUS.md` — live state: what works, what is in flight, next steps. Update it when you finish a piece of
  work.
- `00-PLAN.md` — the technical and design plan.
- `02-DECISIONS.md` — append-only decision log, `D-NNNN` ids, never renumbered. A reversal is a new entry
  that cites the old one.
- `research/` — dated research reports with source URLs.
- `design/` — design system and mockups (synthetic data only).
- `docs/` — user and contributor documentation.

## Working conventions

- Run `pnpm typecheck` and `pnpm test` before you push; CI runs the same plus DB tests.
- Commit as you go with clear messages. Never force-push.
- Work on a branch and open a pull request; `main` must stay green.
