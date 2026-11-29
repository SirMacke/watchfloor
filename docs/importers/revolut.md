# Revolut (account statement)

Format id `revolut-statement`. Swedish and English headers are both recognised.

## Export

In the Revolut app: **Home → Accounts → (a currency account) → ⋯ → Statement**, choose the full period and
the spreadsheet format (CSV). Repeat for each currency; import all files together so exchanges pair across
currencies. Keep the file names (`account-statement_<from>_<to>_…`): they state the period, so months in it without
a transaction count as complete too.

## What you get

- Card payments, ATM withdrawals, top-ups, refunds and cashback, exchanges (both legs), transfers, interest,
  fees (non-zero fees as their own rows), dividends.
- Transfers to and from vaults and savings products paired as own-account transfers.
- End-of-day balances per product and currency, so no known balance has to be entered.
- Only completed rows are imported; rows in any other state are counted per state and skipped.

## Own names

Transfers to or from your own names count as own-account transfers; the wizard lists the names.

## Quirks

- Money-market ("flexible account") and vault statements are separate exports and are not read; enter their
  balances by hand or from their own statements.
