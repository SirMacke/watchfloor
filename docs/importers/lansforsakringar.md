# Länsförsäkringar (bank statement PDF)

Format id `lansforsakringar-statement`. Two layouts are recognised:

- **Kontoutdrag**: the bank's statement for a period (Privatkonto, Sparkonto, business accounts).
- **Transaktionshistorik**: the internet bank's printout of an account's transaction list.

## Export

Kontoutdrag: in the internet bank, **Konton → (account) → Kontoutdrag**, pick the period and download the PDF.
Transaktionshistorik: open the account's transactions, filter the dates and print the page to PDF.

Import several periods or both layouts together: a row that appears in more than one file (same booking date,
amount and balance) is stored once.

## What you get

- Every row with its booking date (the first date column), text, amount and the balance after it.
  Continuation lines (`Referens …`) are skipped.
- End-of-day balances from the running balance, and the statement's balance at the end of the period.
- A check of the first row against the opening balance (`Ingående saldo`).
- Spending sorted into categories by the built-in rules (see [Importer guides](README.md)).

## Types

The text (and on the printout the transaction type) decides, as for [Skandia](skandia.md). On a savings account
(the product name contains "spar", such as Sparkonto) every row other than interest, tax and fees is read as an
own-account transfer, including `Fondsparande` (monthly fund purchases).

## Quirks

- The printout has no balance in its header that can be dated, so it gives row balances only.
- The internet bank's printout may stop after a fixed number of rows; prefer the Kontoutdrag for long periods.
- Annual statements (Årsbesked), trade confirmations and account information printouts are not transaction
  lists and are not recognised.
