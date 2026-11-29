# SIE4 (Swedish bookkeeping export)

Values a company you own at book equity, month by month, with its balance sheet, P&L and equity bridge.
SIE4 is the standard export of every Swedish bookkeeping program.

## Export

In your bookkeeping program, export **SIE type 4** (sometimes "SIE 4E" or "SIE-fil med verifikationer") for
each fiscal year you want. The file usually ends in `.se`. Export the current year again whenever you want
fresh months; a re-export with no financial change creates nothing new.

## Options in the wizard

| Option | Meaning |
|---|---|
| Company | An existing company, or **From file**: created from the company name in the file |
| Account | The account of class *company* that holds the shares. Without one, the statements are stored but nothing is counted in net worth; create the account first (class *company*, linked to the company, with your ownership share) |
| Owner | The person who owns the shares (create yourself as a holder first, e.g. by adding any account) |
| Conditional | Mark the shareholder contributions on account 2093 as conditional (villkorat aktieägartillskott) |
| Covered | The date up to which the open year's books are complete. Months after it are kept but marked unverified |

## What you get

- One book-equity value per covered month, counted in net worth × your ownership share.
- Monthly balance sheet and P&L grouped into BAS sections, with account-level detail.
- An equity bridge: opening equity, contributions, share issues, result, dividends, repayments, closing.
- Reconciliation against the file's own year-end balances and results, with differences listed per account.

## Quirks

- Files declared `#FORMAT PC8` are read as CP437; a file that is really UTF-8 is detected and read as such.
- A prior year counts as covered when it reconciles; the current year needs a **Books complete to** date because the
  books may still change.
- Files without vouchers (`#VER`) use the monthly account balances (`#PSALDO`) if present, otherwise only a
  year-end figure.
- Contribution repayments reduce the oldest contribution within the same file only.
