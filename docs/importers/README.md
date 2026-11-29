# Importer guides

Watchfloor reads the files your banks, brokers and platforms let you download. Nothing logs in on your
behalf. Drop the files on **Import file** (`+` → Import, or Data → Import file); the app recognises supported exports by their header
(PDF statements by the text of their first page) and previews everything before it stores anything. Re-importing the same file, or an overlapping period,
inserts nothing twice.

| Source | File | Gives | Guide |
|---|---|---|---|
| Any bank or card | CSV | Transactions, balances if the file has a balance column | [Generic CSV](generic-csv.md) |
| Swedish bookkeeping (any program) | SIE4 (`.se`, `.si`, `.sie`) | A company's monthly balance sheet, P&L and book equity | [SIE4](sie4.md) |
| Avanza | Transactions CSV | Trades, cash flows, transfers, month-end holdings | [Avanza](avanza.md) |
| Montrose | Transactions CSV | Trades, cash flows, transfers, month-end holdings | [Montrose](montrose.md) |
| SaveLend | Transactions CSV per portfolio | P2P cash, principal at cost, interest | [SaveLend](savelend.md) |
| Kameo | Transactions CSV | P2P cash, loans at cost, interest, daily totals | [Kameo](kameo.md) |
| FundingPartner | "Past transactions" xlsx per currency | P2P cash, loans at cost, interest, fees, daily totals | [FundingPartner](fundingpartner.md) |
| Wise | Statement CSV per balance | Transactions and daily balances per currency | [Wise](wise.md) |
| PayPal | Activity download CSV | Transactions and daily balances per currency | [PayPal](paypal.md) |
| Revolut | Account statement CSV per currency | Transactions and daily balances per product | [Revolut](revolut.md) |
| Skandia | Account statement PDF ("Kontoutdrag") per account | Transactions and daily balances | [Skandia](skandia.md) |
| Northmill | Account statement PDF (Personkonto, Rörligt sparkonto) | Transactions and daily balances | [Northmill](northmill.md) |
| Länsförsäkringar | Bank statement PDF, or the internet bank's transaction printout | Transactions and daily balances | [Länsförsäkringar](lansforsakringar.md) |
| Froda, Fedelta | Savings account statement PDF | Transactions and daily balances | [Froda](froda.md), [Fedelta](fedelta.md) |
| eToro | Account statement xlsx | Realised equity ledger, statement-date total equity | [eToro](etoro.md) |
| Kraken | OHLCVT price archive | Daily crypto prices for holdings you enter | [Kraken prices](kraken-prices.md) |

Anything else: enter a month-end value by hand (`+` → Value), which is always enough, or
[write an importer](../contributing-importers.md).

## How an import works

1. **File.** Drop one or more files. Several files of the same format go in together (e.g. one per currency),
   so transfers between them can be paired.
2. **Map.** Each account, portfolio or currency balance found in the files is mapped onto one of your
   Watchfloor accounts, or skipped. The mapping is remembered for the next import of the same source.
3. **Preview.** Counts, date range, totals per currency, duplicates, warnings, and the own-account transfers
   the file suggests. Nothing is stored yet.
4. **Approve.** Rows are stored with the file's checksum and parser version; the original file is archived
   encrypted.

**Balances.** A file with a running balance gives daily balances directly. A file with transactions only
(Avanza, Montrose, SaveLend) needs one known balance to work out the month-end values from; enter it in the
import preview or as a value by hand. Months before the earliest value stay "no value", never zero.

**Complete months.** Cash flow counts a month as complete only when every cash account open in it has a file
that lists all of that month's transactions; otherwise its spending is shown as partial, naming the accounts
without one. A PDF bank statement covers its printed period. An export covers the whole calendar months between
its first and last row: export from the account's first transaction (or the period you want) to today, and import
all files of one export together. Yearly files that do not overlap leave the days between them uncovered.
Imports made before an importer recorded this can be counted without importing again:
`POST /api/imports/archive/coverage` lists what the archived files cover, and `{"apply": true}` records it.

**Own-account transfers.** Moving money between your own accounts is not income or spending. Importers mark
likely transfers; you confirm them in the preview. Wise, PayPal and Revolut recognise transfers to or from
you by name: the wizard lists the names it uses (by default your holder names).

**Spending categories.** Card and bank payments are sorted into categories (groceries, restaurants, transport,
subscriptions, shopping, housing, utilities, health, travel, leisure, fees) by a built-in list of common merchant
names, so the Cash flow page shows where the money goes. Payments to the tax agency count as tax, payments to
your own brokers, savings banks and investment platforms as own-account transfers, and salary as income: none
of them is spending. Anything the list does not know is "Unclassified". The list is a data file
(`packages/domain/src/spending-rules.json`) that anyone can extend with more generic merchants.

**Menus change.** Provider menu paths below were checked in late 2026; if one has moved, look for
"transactions", "statement" or "export" in the provider's web app or help pages.
