# SaveLend (transactions)

Format id `savelend-transactions`. P2P lending.

## Export

In SaveLend's web app, export the transaction list as CSV **once per portfolio**, covering the period from the
portfolio's first deposit. Keep the downloaded file names: the portfolio appears only in the name
(`transactions_<portfolio>_<from>-<to>.csv`). Import all portfolio files together so transfers between
portfolios pair up.

## What you get

- Deposits, withdrawals, transfers between portfolios, loan purchases (primary and secondary market),
  principal repayments, interest, late-payment fees, service fees and preliminary tax.
- Per portfolio: month-end cash, principal at cost, interest year to date, and the account total
  (cash + principal).

## Quirks

- **No balances in the file.** The loan book is rebuilt from zero, which is right only when the file starts at
  the portfolio's first deposit.
- Principal is at cost: impairments and recoveries are not in the file. Take them from SaveLend's yearly
  statement as a manual value if they matter.
- "Forward flow" rows are not recognised yet; they import as "other" and move cash but not principal.
