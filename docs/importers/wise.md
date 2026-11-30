# Wise (statements)

Format id `wise-statement`.

## Export

In Wise's web app, open each balance → **Statements**, choose the period and download as **CSV**. Wise
delivers a ZIP with one CSV per currency balance: unzip it and import all CSVs together, so conversions pair
across currencies.

Keep the names Wise gives the files (`statement_<balance id>_<currency>_<from>_<to>.csv`): the two dates state
the period the export covers, so every month of it counts as complete in Cash flow, also months without a
transaction. A renamed file counts only over the months between its first and last row.

## What you get

- Card payments, direct debits, transfers, money added, conversions (both legs linked), interest, fees
  (each fee is its own row), cashback.
- End-of-day balances per currency from the running balance, so no known balance has to be entered.

## Own names

A transfer to or from one of your own names is an own-account transfer, not spending or income. The wizard
shows the names it uses (by default your holder names); add the spelling Wise prints if it differs.

## Quirks

- Jars, interest and stock balances have their own exports and are not covered.
- Transaction types not listed above import as "other".
