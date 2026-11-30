# FundingPartner (past transactions)

Format id `fundingpartner-transactions`. P2P lending.

## Export

In FundingPartner's web app, download **Past transactions** as an Excel file (`.xlsx`), **one per currency**,
from your first deposit to today. Import all currency files together so transfers between them pair up.

## What you get

- One cash account per currency (`fundingpartner:SEK`, ...).
- Deposits, automatic payouts to your bank, loan disbursements (purchases), borrower payments split into
  principal, gross interest and platform fee, currency transfers.
- A daily account total per currency: cash + disbursed − repaid principal.
- The loan book per currency (D-0035): uninvested cash and outstanding principal at each month end and on the
  file's last day, for the P2P page's balances. Late principal and maturity are not in the file.

## Several currencies

Each currency keeps its own totals and its own loan book, in that currency; nothing is converted at import. Map
each currency to an account in one of two ways:

- **One account per currency** (for example "FundingPartner SEK" and "FundingPartner NOK"), each valued as one total.
- **One account for all of them**, with **Value entry: Per holding** and every currency listed. Each currency's
  total is then that currency's part of the account and is counted at its own rate each month.

An account valued as one total has room for one currency's total: with two currencies mapped to it only the
latest would count, and the preview says so. To change such an account, set its value entry to Per holding from
its opening date (`PATCH /api/accounts/<id>` with `mode: "components"` and `modeFrom`; the account form switches
from today only) and commit the import again. The P2P page shows a column per currency either way.

## Quirks

- The header can sit under a title row; the first ten rows are searched.
- Principal is split per payment and rounded, so a complete history can dip a few öre below zero; only a
  shortfall beyond one currency unit marks the file as partial history (no totals then).
- Net interest is checked against gross interest minus fee; a mismatch gives an `interest-mismatch` warning.
