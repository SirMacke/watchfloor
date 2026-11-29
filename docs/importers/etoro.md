# eToro (account statement)

Format id `etoro-statement`. An Excel workbook, not a CSV.

## Export

In eToro's web app: **Settings → Account → Account statement**. Choose the period (from account opening) and
download the **Excel** (`.xlsx`) version. Several statements can be imported together.

## What you get

- The realised-equity ledger: deposits, withdrawals, position opens and closes (realised profit or loss),
  dividends, fees (overnight, commission, withdrawal, conversion), stamp duty, interest and staking.
- Total equity including open positions at the statement's start and end dates (from the Account Summary
  sheet), as values.
- Closed positions per month, for a cross-check against the activity sheet.

## Quirks

- Unrealised value exists only at the statement boundaries. For month-ends in between, download one statement
  per month, or enter month-end values by hand.
- Timestamps carry no time zone; dates are taken as printed.
- The Dividends sheet (withholding tax) and the Financial Summary are not read.
- eToro values are never rebuilt from movements, because the ledger tracks realised equity only.
