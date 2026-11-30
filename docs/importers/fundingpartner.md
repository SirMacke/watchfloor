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

## Quirks

- The header can sit under a title row; the first ten rows are searched.
- Principal is split per payment and rounded, so a complete history can dip a few öre below zero; only a
  shortfall beyond one currency unit marks the file as partial history (no totals then).
- Net interest is checked against gross interest minus fee; a mismatch gives an `interest-mismatch` warning.
