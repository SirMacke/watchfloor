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
in `data/local/`. Stop it with Ctrl+C; your data stays. To update, stop it, run `git pull` and `pnpm install`, and
start it again: it builds the app anew when the code has changed.

On first start it generates `data/local/master.key`, the key that encrypts the original files you import.
Copy its contents into your password manager now; [step 7](#7-back-up) covers the rest.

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
     A savings account that pays interest once a year shows interest it has added up but not paid out
     ("upplupen ränta"): type it in **Accrued interest**, beside the balance. It counts in the account's value
     and in net worth, and the pages keep it apart from what you can withdraw.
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
closed it is shown as it stands today, as provisional: Cash flow and Planning work from the first value on. Charts
set a month apart only when that tells months apart: the month in progress, and months that are not closed once
others are.

## 7. Back up

`pnpm backup` writes an encrypted copy of `data/local/` (the database and the archived original files) into
`data/backups/`. It uses [age](https://age-encryption.org) and refuses to run without it: it never writes an
unencrypted copy.

1. Install age (`brew install age`, `apt install age`, `winget install FiloSottile.age`) and make a key pair,
   ideally on another device:

   ```sh
   age-keygen -o watchfloor-backup.key      # prints: Public key: age1...
   ```

   Put `watchfloor-backup.key` (the private key) in your password manager, not in `data/`.
2. Save the public key for Watchfloor: `echo age1... > data/age-recipients.txt` (or set `AGE_RECIPIENTS`).
3. Stop `pnpm local` (Ctrl+C), then:

   ```sh
   pnpm backup                                          # data/backups/local-YYYYMMDDTHHMMSSZ/
   AGE_IDENTITY_FILE=/path/to/watchfloor-backup.key pnpm restore-test   # checks the newest set
   ```

   PGlite is a single-process database, so the backup refuses while the app is running, and `pnpm local`
   refuses to start during a backup or while another copy runs on the same data folder. The newest 14 sets are kept (`BACKUP_RETENTION`).
4. Copy `data/backups/` to another disk, machine or cloud storage. On the same disk it does not survive the disk.

`pnpm restore-test` decrypts a set in memory and checks the hashes, opens the database and compares the
schema revision and the archive's file count; nothing decrypted is written to disk. To restore, move
`data/local/pglite` and `data/local/archive` aside and run
`AGE_IDENTITY_FILE=... pnpm restore local-YYYYMMDDTHHMMSSZ`, then put `master.key` back from your password
manager before `pnpm local`.

| What | Where |
|---|---|
| Backup sets (`data/backups/`) | Copied to another disk, machine or cloud storage |
| age private key (`watchfloor-backup.key`) | Your password manager, never in `data/` or with the sets |
| `data/local/master.key` | Your password manager too: the sets do not contain it, and the archived originals need it |

## Next

- [Self-hosting](self-hosting.md) on a home server or VPS, with or without Cloudflare.
- [Configuration reference](configuration.md).
- [Security notes](security.md) before you load real data.
- [Adding an importer](contributing-importers.md) for your bank's export.
