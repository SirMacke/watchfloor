# Montrose (transactions)

Format id `montrose-transactions`. One file can hold all your Montrose accounts.

## Export

In Montrose's web app, open the transaction history and export it as CSV for the period since the account
opened. (The exact menu was not confirmed when this was written; look under transactions or account
history.)

## Mapping

Each `Konto` value becomes one source. The account type (ISK, AF, KF) is shown when the account name says
it; otherwise set it on the Watchfloor account.

## What you get

- Buys and sells with signed quantities per ISIN, price, currency.
- Deposits and withdrawals (Swish, Trustly and bankgiro suggested as transfers), dividends, interest, taxes,
  fees, currency exchanges.
- Transfers between your Montrose accounts paired; month-end holdings rebuilt from the trades.

## Quirks

- **No balances in the file.** Cash needs one known balance, entered in the import preview or as a value by hand.
- Whether the total already includes brokerage is decided per trade from quantity × price; when currencies
  differ it is assumed included, with one warning.
- Security transfers and corporate actions import as "other" with their quantity.
