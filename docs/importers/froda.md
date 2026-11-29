# Froda (savings account statement PDF)

Format id `froda-statement`. Fedelta's statement has the same layout: see [Fedelta](fedelta.md).

## Export

In Froda's web bank: open the savings account → **Kontoutdrag**, pick the period and download the PDF.

## What you get

- Every row ("Kontohändelser under perioden") with its date, transaction type, message, amount and the balance
  after it.
- End-of-day balances from the running balance, and the printed balance on the date the statement was created
  (also for a period without transactions).

## Types

| Transaktionstyp | Imported as |
|---|---|
| `Insättning` | Deposit: own-account transfer |
| `Uttag` | Withdrawal: own-account transfer |
| `Ränta`, `Räntebetalning`, `Kapitaliserad ränta` | Interest |
| `Skatt`, `Preliminärskatt` | Tax |
| `Avgift` | Fee |
| Anything else | Other, with a warning |

A savings account at Froda pays out only to your linked account, so deposits and withdrawals are own-account
transfers.

## Quirks

- Interest that has accrued but not been paid is not on the statement. Enter it by hand with the month's value
  (Enter value → Accrued interest).
