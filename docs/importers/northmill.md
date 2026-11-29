# Northmill (account statement PDF)

Format id `northmill-statement`. Covers the Personkonto (card account) and the Rörligt sparkonto
(variable-rate savings account).

## Export

In the Northmill app or web bank: open the account → **Kontoutdrag**, pick the period and save the PDF. The web
app opens statements in a new tab; save it from there. Import the accounts' files together so transfers between
them are paired.

## What you get

- Every row with its date, text, amount and the balance after it, over all pages. Amounts with or without a
  space before `kr` (`9 000,00 kr`, `9000,00kr`) are both read.
- End-of-day balances from the running balance.
- For a statement without transactions, the printed balance on the print date.
- Spending on the card account sorted into categories by the built-in rules (see [Importer guides](README.md)).

## Types

| Text | Imported as |
|---|---|
| `Ränta`, `Kapitalisering av ränta` | Interest |
| `Skatt` | Tax |
| `Cashback` | Refund |
| An account number (`9999-0000000`) | Probable own-account transfer, shown for approval |
| Savings account: `Överföring`, `Insättning`, `Uttag` | Own-account transfer |
| Card account: merchants, `Insättning med Swish`, `Uttag` | Spending (money out) or income (money in) |

## Quirks

- The header balance of a card-account statement can include a payment that is booked the day after the print
  date, so it is used only when the statement has no rows.
- Fixed-rate accounts ("Fasträntekonto") are not listed on the savings statement; enter their values by hand.
