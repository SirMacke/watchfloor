# PayPal (activity download)

Format id `paypal-activity`. Swedish and English headers are both recognised.

## Export

In PayPal's web app: **Activity → Statements/Reports → Activity download** (Swedish: *Aktivitet → Rapporter →
Aktivitetsrapport*). Choose the period, "Balance affecting" or all transactions, and **CSV**. One file per
year is fine; import them together. A file named `Aktivitetsrapport_<year>` counts as complete for that whole
year (up to the day of the import), so for a year without activity import its (empty) report together with one
that has rows.

## What you get

- Payments, refunds, card and bank deposits into PayPal, withdrawals, currency conversions (legs linked by
  reference id), fees as their own rows.
- End-of-day balances per currency from the balance column.
- Authorisation (memo) rows are skipped and counted.

## Own names

As for Wise: transfers to or from your own names count as own-account transfers; the wizard lists the names.

## Quirks

- A card-funded payment shows the funding as a deposit into PayPal; pair it with the bank-side debit in the
  preview.
- English files: the day/month order is guessed (day first unless impossible).
