# Kameo (transactions)

Format id `kameo-transactions`. P2P lending.

## Export

In Kameo's web app, open your account page (**Mitt konto**) and export the transaction history as CSV from
the first deposit to today.

## What you get

- One cash account per currency (`kameo:SEK`, ...).
- Deposits, withdrawals, loan payouts (as purchases), refunds of cancelled loans, amortisations, interest,
  late interest, currency exchanges (paired across currencies).
- A daily account total per currency: available cash + reserved cash + outstanding loans at cost.
- The loan book per currency (D-0035): uninvested cash (available + reserved) and outstanding loans at each month
  end and on the file's last day, for the P2P page's balances. Late principal and maturity are not in the file.

## Quirks

- The file is UTF-8 but some fields may carry Latin-1 bytes; they are repaired automatically (one
  `encoding-mixed` warning).
- Kameo keeps three sub-ledgers (available, reserved, commitments). Moves between them are not imported;
  commitments (bids) are not part of the value.
- The loan book starts at zero: if the file does not start at your first deposit, you get a
  `partial-history` warning and no totals.
