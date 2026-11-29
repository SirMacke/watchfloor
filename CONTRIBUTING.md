# Contributing

Thanks for helping. Issues and pull requests are welcome; for anything larger than a fix, open an issue
first so the approach can be agreed before you build it.

## Ground rules

- **Public-safe, always.** Never commit real financial data: no real names, account numbers, balances,
  wallet addresses, organisation numbers, e-mail addresses, keys, real exports or screenshots of real data,
  not even in a branch you later delete. Fixtures are synthetic and obviously fake. Secrets in tests are
  generated at run time, never written as literals. Details: [`AGENTS.md`](AGENTS.md) (rule 1) and
  [`docs/security.md`](docs/security.md).
- **Small, tested changes.** Keep a pull request to one concern and follow the conventions of the code around
  it. Money is a decimal string, never a float; dates are `YYYY-MM-DD`.
- **Read-only by design.** Connectors and importers never need credentials that can move money.

## Setup and checks

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm --filter @watchfloor/web test
pnpm build && pnpm --filter @watchfloor/web smoke:local
gitleaks detect --source . --config .gitleaks.toml --redact
```

CI runs the same plus a Postgres 17 job, the production smoke test, the container stack and the image build.

## Common contributions

- **A new export format:** [docs/contributing-importers.md](docs/contributing-importers.md).
- **A fix in an existing importer:** add the case to the synthetic fixture generator and a test, bump the
  parser version if the same file now parses differently.
- **Docs:** the user docs are in [`docs/`](docs); package internals are in each package's README.

Design and agent conventions (`AGENTS.md`, `STATUS.md`, `02-DECISIONS.md`) document how the project is
run; you do not need to update them in a pull request unless asked.

By contributing you agree that your contribution is licensed under the [AGPL-3.0](LICENSE).
