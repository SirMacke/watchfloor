# Quickstart

From a fresh clone to your own accounts in about 15 minutes. Three ways to run Watchfloor:

| Goal | Command | Needs |
|---|---|---|
| Look around with synthetic data | `pnpm demo` | Node 22, pnpm 10 |
| Your own data on this computer | `pnpm local` | Node 22, pnpm 10 |
| Your own data on a server, always on | Docker Compose ([self-hosting](self-hosting.md)) | Docker with Compose v2 |

No Docker is needed for the first two: the database is [PGlite](https://pglite.dev), an in-process Postgres
that stores its files in the repository's `data/` folder (ignored by git).

## 1. Install

```sh
git clone https://github.com/SirMacke/watchfloor.git
cd watchfloor
corepack enable            # provides the pnpm version pinned in package.json
pnpm install --frozen-lockfile
```

Node 22.13 or later is required (`.node-version` pins the version CI uses).

## 2. Try the demo

```sh
pnpm demo
```

Open <http://localhost:3000>. A synthetic persona with history from 2013 across cash, brokerage,
companies, P2P lending, physical assets and crypto is loaded into `data/demo/` on first start. The header shows
`DEMO`. Nothing you do here touches your own data, and deleting `data/demo/` resets it.

The demo runs the development server, which admits only connections from this computer (`AUTH_MODE=dev`).

## 3. Start your own instance

```sh
pnpm local
```

This builds the app once (a minute or two), then starts it on <http://localhost:3000> in
[local single-user mode](configuration.md#authentication): no sign-in, bound to `127.0.0.1`, an empty database
in `data/local/`. Stop it with Ctrl+C; your data stays. After `git pull`, run `pnpm build` (or
`pnpm local --build`) before starting again.

On first start it generates `data/local/master.key`, the key that encrypts the original files you import.
Back it up together with `data/local/` (see [Security](security.md#backups)).

Set your reporting currency and timezone before you add data if they are not SEK and `Europe/Stockholm`:

```sh
WATCHFLOOR_BASE_CURRENCY=EUR WATCHFLOOR_TIMEZONE=Europe/Berlin pnpm local
# PowerShell: $env:WATCHFLOOR_BASE_CURRENCY='EUR'; $env:WATCHFLOOR_TIMEZONE='Europe/Berlin'; pnpm local
```

## 4. Add your first accounts

An empty instance shows a three-step guide on Overview: add an account, enter a value or import a file,
close the month. The step to do next carries the button.

1. **Add account.** Name it (e.g. "Savings"), pick its category (cash, brokerage, company, P2P, physical,
   crypto, loan), pick or create the **owner** (you, as a person; or a company you own), the bank or
   provider, the currencies and the date it opened. The owner you create first is used as the default from
   then on.
2. **Give it a value.** Either:
   - **Enter value** (the `+` menu → Value): the balance on a date. One value per month is enough; history
     starts wherever your evidence starts, and months without a value show as unknown, never as zero.
   - **Import** a file from the provider (next step).
3. Repeat for each bank, broker, wallet, loan platform, company and asset. Liabilities (loans, credit cards)
   are accounts too; they are subtracted once in totals.

## 5. Import a first file

Open **Import file** (`+` → Import, or Data → Import file) and drop one or more files. The screen links to a
guide per bank or broker that says where to find the export (the same texts as `docs/importers/`):

- A **supported export** (Avanza, Montrose, SaveLend, Kameo, FundingPartner, Wise, PayPal, Revolut, eToro) is
  recognised by its header. Map each source account in the file onto a Watchfloor account (or skip it),
  preview, approve. The mapping is remembered for the next import of the same source.
- **Any other bank CSV** goes through the generic mapper: choose the account, then the date, amount (or
  in/out) and optional balance columns, and the date and number format. The text encoding is detected.
  A file that is not a statement is refused at the first step.
- An **SIE4 file** (Swedish bookkeeping export) values a company you own at book equity, month by month.

Every import is previewed before anything is stored, and re-importing the same file inserts nothing. Which
file to download from each provider, and its quirks: [importer guides](importers/README.md).

## 6. Exchange rates, then close a month

Accounts in other currencies need exchange rates. A production instance (`pnpm local`, Compose) fetches them
once a day after 17:30 from the Riksbank, falling back to the ECB. To fetch the full history right away:

```sh
curl -X POST -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' -d '{}' \
  http://localhost:3000/api/jobs/fx-backfill
```

When a month's values are in, close it: **Data → Close month**, or the button on Data itself. Data shows the
month waiting to be closed and which accounts still lack a value for it. A close freezes that month's net worth
with its inputs; a later correction creates a new version instead of editing the old one. Until a month is
closed it is shown as it stands today and marked "not closed": Cash flow and Planning work from the first value on.

## Next

- [Self-hosting](self-hosting.md) on a home server or VPS, with or without Cloudflare.
- [Configuration reference](configuration.md).
- [Security notes](security.md) before you load real data.
- [Adding an importer](contributing-importers.md) for your bank's export.
