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
| Numbers | Auto, Swedish (`1 234,56`), or dot decimals (`1234.56`) |
| Sign | Inflow positive (usual), or outflow positive (some card exports) |
| Order | Newest first or oldest first: decides which row is a day's closing balance |

## What you get

One movement per valid row; with a balance column, one end-of-day balance per date and currency. Rows that
cannot be read become warnings with their line number; the rest still imports. Identical rows in one file are
kept apart, so two real coffee purchases of the same amount on the same day both count.

## Quirks

- Without a balance column, enter one balance by hand (any date) so month-ends can be rebuilt.
- A bare `1.234` is read as one point two three four in Auto mode; choose Swedish numbers for dot-thousands
  files.
- Limits: 8 MiB and 100 000 rows per file.
