# Avanza (transactions)

Format id `avanza-transactions`. One file can hold all your Avanza accounts.

## Export

In Avanza's web app: **Min ekonomi → Transaktioner**. Select all accounts, set the period (from the first
transaction to today), and export to CSV. Several files (e.g. one per year) can be imported together.

## Mapping

Each Avanza account number in the file becomes one source; map it onto a Watchfloor brokerage or cash
account. The wizard shows the account type when the rows reveal it (KF from its risk premium and yield tax
rows, savings from cash-only rows); ISK and AF look the same in the file, so check those yourself.

## What you get

- Buys and sells with quantity, price, currency and ISIN; brokerage as its own fee row.
- Deposits, withdrawals, dividends, interest, taxes (withholding, yield tax) and fees.
- Transfers between your Avanza accounts paired automatically; withdrawals to a bank suggested as transfers.
- Month-end holdings rebuilt from the trades, valued at each instrument's last trade price. They are stored
  whether or not "Month ends" (the cash rebuild) is on. On an account valued as one total they fill the holdings
  list on the account page and do not change the total.

## Quirks

- **No balances in the file.** Cash needs one known balance (from an account statement or year-end report),
  entered in the import preview or as a value by hand.
- Fund switches, splits and security transfers depend on Avanza's labels and may import as "other" with
  their quantity; check holdings after the first import.
- The fee and holdings report and the settlement-note download are not read.
- **Holdings need the whole history.** They are counted from the first trade in the files; units bought before
  the files start are missing. Holdings are stored at each month end and on the last day of the files, so
  the current month's trades show straight away.
- **Prices are trade prices** unless you add others. A holding is valued at its newest price on or before the month
  end: its last buy or sell, a price entered by hand (`POST /api/instruments/:id/prices`), or one from a price
  provider the instance turned on (`WATCHFLOOR_PRICE_PROVIDERS`, D-0034).
