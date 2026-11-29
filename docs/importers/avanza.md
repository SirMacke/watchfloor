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
- Month-end holdings rebuilt from the trades.

## Quirks

- **No balances in the file.** Cash needs one known balance (from an account statement or year-end report),
  entered in the import preview or as a value by hand.
- Fund switches, splits and security transfers depend on Avanza's labels and may import as "other" with
  their quantity; check holdings after the first import.
- The fee and holdings report and the settlement-note download are not read.
