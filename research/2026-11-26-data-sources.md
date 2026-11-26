# Data sources: Swedish and international institutions (2026-11-26)

Research-agent report on how to get balance and history data per institution.
Checked directly: Enable Banking coverage endpoint for Sweden
(`https://enablebanking.com/api/aspsps?country=SE`, 126 institutions). Items
marked "unverified" are inferences.

## Key conclusions

1. **Enable Banking is the only realistic free PSD2 route for an individual.** Its free restricted production mode covers accounts you link yourself and is "solely for … personal use of private individuals" ([terms](https://enablebanking.com/terms), [linked accounts](https://enablebanking.com/docs/api/linked-accounts/)). Swedish list includes Skandia, Länsförsäkringar Bank (BankID, decoupled or redirect), Klarna (beta), Revolut, Wise, PayPal. Not covered: Northmill, Collector, Froda, Fedelta, Avanza, Montrose, eToro. Consent lasts at most 180 days per bank, then BankID re-auth.
2. **Other aggregators are effectively closed to individuals.** GoCardless Bank Account Data (ex-Nordigen) stopped new accounts in July 2025 ([Actual docs](https://actualbudget.org/docs/advanced/bank-sync/gocardless/)); Tink needs sales/compliance review ([Tink](https://tink.com/scale)); Salt Edge's free plan is time-limited, production via sales ([Spectre](https://saltedge.com/products/spectre)); Plaid EU onboards businesses (unverified for individuals).
3. **PSD2 gives current balance + transactions, not balance history.** Typically 90 days, up to 24 months, Swedbank up to ~3 years ([GoCardless overview](https://docs.gocardless.com/bank-account-data/overview), [EB Sweden](https://enablebanking.com/docs/markets/se/)). Monthly history is reconstructed by walking back from today's balance; older history comes from statements. Savings accounts at niche banks are often not "payment accounts" and fall outside PSD2.
4. **Montrose has an official read channel**: since 2026-04-23 a user-activated MCP connector exposing holdings, cash, value, transactions and credit data. Renewal period disputed: 7 days ([Montrose](https://www.montrose.io/blogg/montrose-mcp-koppla-portfoljen-till-ai)) vs 90 days ([ISK-guiden](https://isk-guiden.se/montrose-mcp/)).
5. **eToro has a public API with daily balance history** for the last 12 months (`fromDate`/`toDate`, max 365 days, any display currency) ([docs](https://api-portal.etoro.com/api-reference/balances/get-historical-balance-snapshots.md)). Keys can place trades ("Anyone with both keys can execute trades"): store as high-value secrets.
6. **Fedelta = Fedelta Finance AB** (Borås), credit-market company since 2025, SME lending, covered savings on the Vilja platform ([FI](https://www.fi.se/en/our-registers/company-register/details?id=164678), [Vilja](https://viljasolutions.com/fedelta-becomes-a-credit-market-company-and-is-live-with-vilja-deposit-for-its-savings-offering/)). Froda savings also on Vilja ([Froda](https://www.froda.se/en/sparkonto)). No API or aggregator coverage.

## Institution table

Automation: **A** unattended API · **B** API/connector needing periodic BankID/consent · **C** statement import · **D** scraping or manual entry.

| Institution | Best method | Level | History | Notes / URL |
|---|---|---|---|---|
| eToro | Official public API (balances, portfolio, trades, cash transactions) | A | 12 mo daily via API; older from statement export | [api-portal.etoro.com](https://api-portal.etoro.com/llms.txt) |
| Montrose (ISK) | Official MCP connector from own MCP client | B (7–90 d) | Transactions; value history rebuilt | [blog](https://www.montrose.io/blogg/montrose-mcp-koppla-portfoljen-till-ai) |
| Avanza (ISK, KF) | Unofficial libs: `avanza-api` (PyPI, TOTP), `avanza-ts` (BankID QR). Fallback: CSV export (ISK confirmed; KF unverified) | B/C | Full transactions; value chart via libs (unverified) | [pypi](https://pypi.org/project/avanza-api), avanza-ts on GitHub (AnteWall). May break; ToS risk |
| Länsförsäkringar bank | Enable Banking | B (180 d) | Transactions ~90 d+ | Decoupled BankID |
| Länsförsäkringar funds/ISK | PDF statements or scraping | C/D | Statements | Not PSD2 |
| Skandia bank | Enable Banking | B | Transactions | [Skandia OB doc](https://www.skandia.se/globalassets/pdf/openbanking/skandiabanken---technical-documentation-open-banking-1.06.pdf) |
| Skandia funds/ISK | Statements or scraping | C/D | — | Not PSD2 |
| Klarna | Enable Banking (beta, decoupled) | B | Transactions | Savings exposure unverified |
| Revolut | Enable Banking; in-app CSV/PDF | B/C | Full via statements | Own OB API needs regulated TPP ([dev](https://developer.revolut.com/docs/guides/build-banking-apps)); vaults may be missing |
| Wise | Enable Banking (EEA); CSV/PDF statements | B/C | Full via statements | EEA personal tokens can't read balance statements ([Wise](https://docs.wise.com/guides/developer/auth-and-security/personal-api-token)) |
| PayPal | Enable Banking (SE, personal); activity CSV | B/C | Reporting API 3 yrs of balances, but setup documented for business accounts | [PayPal balances](https://developer.paypal.com/api/transaction-search/v1/balances-get) |
| Northmill | Manual / PDF / scraping | D | — | No API ([OB tracker](https://openbankingtracker.com/provider/northmill)) |
| Collector Bank savings | Manual / scraping | D | — | PSD2 portal for licensed TPPs only ([portal](https://open-banking-portal.collector.se/)) |
| Froda / Fedelta savings | Manual (predictable interest) | D | Deposits + interest | Vilja platform |
| Coinbase | Read-only "View" API key | A | Full transactions → rebuild | [scopes](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/rest-scopes) |
| Binance | Read-only key; `/sapi/v1/accountSnapshot` + trade/deposit history | A | Recent snapshots; rebuild rest | [docs](https://developers.binance.com/docs/wallet/account/daily-account-snapshoot) |
| Bybit | Read-only key; `/v5/account/transaction-log` | A | 2 yrs API; older via GUI export | [docs](https://bybit-exchange.github.io/docs/v5/account/transaction-log) |
| EVM wallets | Etherscan V2 (free 100k calls/day; some chains paid); Zerion balance chart (free 2k req/day); GoldRush historical balances; DeBank paid | A | Full | [Etherscan](https://kb.etherscan.com/whats-changing-in-the-free-api-tier-coverage-and-why), [Zerion](https://developers.zerion.io/api-reference/wallets/get-wallet-balance-chart.md), [GoldRush](https://goldrush.dev/docs/api-reference/foundational-api/balances/get-historical-token-balances-for-address) |
| BTC addresses | mempool/Blockstream-style explorer API; xpub-aware tooling | A | Full | — |
| Kameo / Savelend / FundingPartner | No public API. Statements, årsbesked, CSV where offered, scraping | C/D | Statements | Export formats unverified |
| Own AB (Swedish company) | SIE4 export (#IB/#UB/#RES) from any Swedish bookkeeping system; Fortnox API (Bookkeeping scope); Bolagsverket open-data API (free, iXBRL annual reports from 2020) | A/C | Monthly via SIE; yearly via iXBRL | [Bolagsverket HVD](https://bolagsverket.se/apierochoppnadata/hamtaforetagsinformation/vardefulladatamangder/apiforvardefulladatamangder.5513.html), [Fortnox scopes](https://www.fortnox.se/developer/guides-and-good-to-know/scopes) |

## Prices and FX for revaluing history

- **FX:** Riksbank SWEA API, free; registered key gives 200 calls/min, 30k/week ([FAQ](https://www.riksbank.se/en-gb/statistics/interest-rates-and-exchange-rates/retrieving-interest-rates-and-exchange-rates-via-api/faq--the-api-for-interest-rates-and-exchange-rates/)). ECB/Frankfurter as secondary (no key, self-hostable).
- **Crypto prices:** CoinGecko free Demo only 365 days history, ~10k calls/month ([docs](https://docs.coingecko.com/demo/reference/coins-id-market-chart)). Kraken OHLC endpoint only 720 candles, but full CSV archives are downloadable ([Kraken](https://docs.kraken.com/exchange/guides/general/historical-data)): use to seed 5 years. CryptoCompare as alternative.
- **Swedish funds:** no free Morningstar API. Avanza fund pages (unofficial libs) or Yahoo `0P…` tickers (yfinance), both unofficial. Cache once fetched.

## Swedish considerations

- **ISK:** schablon tax on quarterly values + deposits; from 2026 the first 300k SEK tax-free (verify). For the tracker this is an estimated future tax liability, not a cash flow.
- **KF:** insurer deducts avkastningsskatt from the account, so balances are already net.
- **BankID** always needs a human: design it as a "re-auth needed" prompt.
- **Scraping / unofficial APIs** breach most banks' terms and may lock the account. Keep read-only, low frequency, own credentials, opt-in.
- **Rotki** snapshots start at first use and don't back-fill net worth. Expect the same; backfill is its own job.

## Recommended ingestion architecture

1. **One balance-snapshot store** per account/date/currency, tagged with source (api / psd2 / statement / manual / reconstructed) and confidence. Transactions, prices and FX in their own tables.
2. **Connector plugins** with one interface (`fetchBalances`, `fetchTransactions`, `authState`), scheduled, browser-based ones in their own container: Enable Banking; eToro API; Montrose MCP client; Avanza unofficial; exchange read-only keys; Etherscan/Zerion; SIE + Bolagsverket.
3. **Re-auth inbox:** expired consent/session shows a "Log in with BankID" task with QR. Balances carry forward until re-auth.
4. **Fallback importers:** CSV/PDF statement parsers (Avanza, Revolut, Wise, PayPal, eToro, Kameo, SIE4) plus fast manual monthly entry with interest accrual for fixed-rate savings.
5. **Backfill job:** replay transactions backwards from the latest known balance to month-ends; revalue holdings with historical prices and Riksbank FX; mark "reconstructed".
6. **Reconciliation:** compare reconstructed balances against anchors (year-end statements, eToro snapshots, SIE #UB); flag differences above a threshold for review, never silently overwrite.

**Open, settle by logging in:** Klarna savings via PSD2, P2P export features, Avanza KF CSV, Fortnox SIE endpoint.
