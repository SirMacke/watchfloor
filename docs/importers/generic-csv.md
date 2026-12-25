# Generic CSV (any bank or card)

For any CSV with one transaction per row. You tell the wizard which columns mean what.

## Export

Download the account's transactions as CSV (sometimes called "export to Excel"; choose CSV if offered) for
the whole period you want. Include a running balance column if the bank offers one: it gives Watchfloor real
daily balances instead of rebuilt ones.

## Options in the wizard

| Option | Choices |
|---|---|
| Account | The Watchfloor account the rows belong to |
| Columns | Date (required); amount, or separate in and out columns; optional text, counterparty, currency, balance |
| Encoding | UTF-8 (default, BOM removed), Latin-1, Windows-1252. Pick Windows-1252 if `å`, `ä`, `ö` look broken |
| Delimiter | Detected (`,` `;` tab `|`) |
| Dates | `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY`, `YYYYMMDD` |
| Numbers | Auto, Swedish (`1 234,56`), or dot decimals (`1234.56`, also with comma thousands: `1,234.56`) |
| Sign | Inflow positive (usual), or outflow positive (some card exports) |
| Order | Newest first or oldest first: decides which row is a day's closing balance. If the dates run the other way, the preview says so |

## What you get

One movement per valid row; with a balance column, one end-of-day balance per date and currency. Rows that
cannot be read become warnings with their line number; the rest still imports. Identical rows in one file are
kept apart, so two real coffee purchases of the same amount on the same day both count.

## Quirks

- Without a balance column, enter one balance by hand (any date) so month-ends can be rebuilt.
- A number such as `4,500` is 4500 in some files and 4.5 in others. Auto reads it the way the file's other
  numbers show (`-900,00` means decimal commas, `89.90` or `1,234.56` decimal dots). When they do not show it,
  the figure is left out with a warning: go back and choose `1234.56` for 4500, or `1 234,56` for 4.5.
- A bare `1.234` is read as one point two three four in Auto mode, unless other numbers in the file have decimal
  commas or two dots (`1.234.567`). Choose Swedish numbers for a dot-thousands file without decimals.
- When all dates run against the chosen order, each day's closing balance is taken in the order of the dates.
  When half or more of them do, the chosen order is kept and the preview asks you to check it. A file with one
  day cannot show its order, so choose it yourself.
- Importing an older file again corrects a day's closing balance. A movement that was stored 1000 times too small
  stays, and the right one is added beside it.
- Limits: 8 MiB and 100 000 rows per file.
