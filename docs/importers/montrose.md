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
- Transfers between your Montrose accounts paired.
- Month-end holdings rebuilt from the trades, valued at each instrument's last trade price. They are stored
  whether or not "Month ends" (the cash rebuild) is on. On an account valued as one total they fill the holdings
  list on the account page and do not change the total.

## Quirks

- **No balances in the file.** Cash needs one known balance, entered in the import preview or as a value by hand.
- Whether the total already includes brokerage is decided per trade from quantity × price; when currencies
  differ it is assumed included, with one warning.
- Security transfers and corporate actions import as "other" with their quantity.
- **Holdings need the whole history.** They are counted from the first trade in the file; units bought before
  the file starts are missing. Holdings are stored at each month end and on the last day of the file, so
  the current month's trades show straight away.
- **Prices are trade prices** unless you add others. A holding is valued at its newest price on or before the month
  end: its last buy or sell, a price entered by hand (`POST /api/instruments/:id/prices`), or one from a price
  provider the instance turned on (`WATCHFLOOR_PRICE_PROVIDERS`, D-0034).
