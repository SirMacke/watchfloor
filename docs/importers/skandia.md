# Skandia (account statement PDF)

Format id `skandia-statement`. One PDF per account and period.

## Export

In Skandia's internet bank: open the account → **Transaktioner**, pick the period with the calendar (typed dates
are ignored by the export) and download the list as **PDF** ("Kontoutdrag"). Repeat per account; import all
files together so transfers between your Skandia accounts are paired.

## What you get

- Every row with its booking date, text, amount and the balance after it, over all pages.
- End-of-day balances from the running balance, so no known balance has to be entered.
- The balance printed in the statement header, on the print date (also for a period without transactions).
- Spending sorted into categories by the built-in rules (see [Importer guides](README.md)).

## Types

The statement has no type column; the text decides:

| Text starts with | Imported as |
|---|---|
| `Ränta` | Interest |
| `Skatt`, `Skatteverket`, `Återbetalning skatt` | Tax |
| `Återbet.`, `Swish återbet.` | Refund |
| `Avgift`, `Kortavgift`, … | Fee |
| `Överföring`, `Överf.`, an account number | Probable own-account transfer, shown for approval |
| A text naming one of your own names | Own-account transfer |
| Anything else (`Swish till`, `BG`, `Insättning`, card purchases) | Spending (money out) or income (money in) |

## Quirks

- An `Överföring` to someone else's account is also read as a transfer; change it in the preview if needed.
- Statements for overlapping periods can be imported together or one after the other; shared rows are stored
  once.
- The annual statement ("Årsbesked") and the cost report are not transaction lists and are not recognised.
