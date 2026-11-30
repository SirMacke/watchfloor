# Free, keyless daily prices for Swedish funds and Nordic ETPs (2026-11-30)

> **Not adopted.** The `dnb-am` and `avanza` providers built from this note were removed (D-0036). Kept as history.

Question: which sources can a self-hosted app query server-side, by ISIN, for the daily price or NAV of a Swedish
fund or a Nordic exchange-traded product (ETP, ETN), once per instrument per day plus a one-off backfill of a few
years of month ends? Endpoints were called keyless with `curl` on 2026-11-30, a few requests each. The test cases
were a Norwegian-domiciled UCITS feeder fund sold only through a Swedish platform's own app, a crypto ETP listed on
Nasdaq Stockholm, a few broad Swedish index and sector funds, a UCITS ETF and a Stockholm share. Decision: D-0034.

## Summary

- **Keyless data exists for every test case**, the platform-only fund and the crypto ETP included.
- **No source is both official and licensed for automated use.** The sites with the widest coverage (Yahoo, Nasdaq,
  Morningstar, Nordnet, justETF) forbid automated collection in their terms. Avanza has no public API and no website
  terms that cover it. A fund company's own NAV file is the most defensible for private use, but it is an
  undocumented page payload, not a published API.
- **Data-quality trap:** Yahoo's history for the crypto ETP is the issuer's USD NAV labelled SEK, then jumps to the
  SEK exchange price on the latest bar. A provider must keep an explicit currency, and NAV and exchange close are
  different series that must not be mixed.
- **Honest default: manual entry**, plus opt-in providers that the instance owner turns on, off by default.

## Source by source

| Source | Keyless | ISIN lookup | Coverage | History | Terms on automated use | Stability |
|---|---|---|---|---|---|---|
| **Fund company NAV file** (DNB Asset Management, through its data vendor) | Yes | Yes (ISIN is the file name) | That company's funds, including funds it manages for other platforms | Daily NAV since launch | DNB AM: "Utom vid privat användning får sådan information varken helt eller delvis lagras, kopieras, publiceras …" (private use allowed). Vendor `robots.txt`: `Disallow: /` | Medium: undocumented file |
| **Avanza** (`/_api`, unauthenticated JSON its pages load) | Yes | Yes (site search accepts an ISIN) | Funds sold on Avanza (not funds sold only elsewhere); ETPs, ETFs and shares on Stockholm and other markets | Funds: daily for ranges up to a year, about weekly over several years. Listed: daily OHLC since listing | No public API; no terms page with an automation clause found; `robots.txt` does not disallow `/_api`. Community clients warn it "can be taken down or changed without warning" | High: undocumented, paths have changed before |
| **Morningstar** (`lt.morningstar.com` widget endpoints) | Yes (an embedded widget key not issued to the app) | Yes | Widest: platform-only funds, ETP NAV and SEK lines | Daily or monthly since launch | Terms prohibit "unauthorized crawling, scraping, or any automated or systematic data extraction"; personal, non-commercial licence; `robots.txt`: `Disallow: /` | Medium-high |
| **Issuer page** (an ETP issuer's product page) | Yes | By product slug, not ISIN | That issuer's ETPs | Daily NAV in USD since launch, in the page's script payload | No terms found | Medium-high: HTML scraping |
| **Nasdaq Nordic** (`api.nasdaq.com/api/nordic`) | Yes | Yes | Listed ETPs, ETFs, shares; no mutual funds | Daily OHLC since listing | Forbids "any process, whether automated or manual, to capture data"; `robots.txt`: `Disallow: /` | Medium |
| **Yahoo Finance** (`query1.finance.yahoo.com`) | Yes (no crumb needed on the day) | Yes | Funds via Morningstar ids, Stockholm ETPs | Daily | Forbids collecting data "using any automated means … without our express, prior permission" | High; wrong currency seen |
| **FT markets data** | Yes | Yes | Funds; ETPs on German venues | Daily | Terms not readable from a script; an archived copyright policy restricts storing content in a database | Medium-high |
| **Nordnet** (`/api/2/main_search`) | Search only | Yes | Funds sold on Nordnet, ETPs | Not confirmed | "det är under inga omständigheter tillåtet att skrapa (scrapea) data eller samla in information automatiskt" | Do not use |
| **justETF** | Yes | Yes | UCITS ETFs only | Daily | T&C 3.1 forbids "using programs to carry out automated price inquiries" | Do not use |
| **Stooq** | No | n/a | n/a | n/a | Downloads now behind a JavaScript bot check | Unusable from a server |
| **Pensionsmyndigheten** fund marketplace | n/a | By PPM fund code | Premium-pension funds only | Not confirmed | No open price file found | Too narrow |
| **Keyed services** (EODHD, Twelve Data, …) | No | Varies | Varies | Varies | Licensed for API use | Low, but needs the user's key |

## Endpoints (verified)

- Fund company NAV: `https://documents.anevis-solutions.com/dnb/<ISIN>-webreport.json` →
  `lineChartData[elementName=priceLineChart].series[0].data = [["YYYY-MM-DD", nav], …]`, currency in the chart's
  `additionalData.currency`. An ISIN it has no report for answers 403.
- Avanza search (POST, JSON): `https://www.avanza.se/_api/search/filtered-search` with
  `{"query":"<ISIN>","searchFilter":{"types":[]},"pagination":{"from":0,"size":10}}` →
  `hits[].orderBookId`, `type` (`FUND`, `CERTIFICATE`, `EXCHANGE_TRADED_FUND`, `STOCK`), `price.currency`.
- Avanza fund: `/_api/fund-guide/guide/<id>` (`isin`, `currency`, `nav`, `navDate`);
  `/_api/fund-guide/chart/<id>/<from>/<to>?raw=true` → `dataSerie[{x: epoch ms, y}]`.
- Avanza listed: `/_api/price-chart/stock/<id>?from=<date>&to=<date>&resolution=day|week|month` →
  `ohlc[{timestamp, open, high, low, close, totalVolumeTraded}]`. Avanza stamps days at Stockholm midnight.

## Cross-check

On 2026-10-30 (the last trading day of October) the sources agreed wherever they publish the same series: the
feeder fund's NAV was the same to four decimals at the fund company, Morningstar and Yahoo; the crypto ETP's
exchange close was the same at Nasdaq and Avanza; a broad index fund's NAV was the same at Avanza, Morningstar and
Yahoo. The ETP's NAV (USD, from the issuer and Morningstar) and its SEK exchange close are different series.

## Recommendation (taken in D-0034)

1. **Default: manual price entry per instrument**, and the trade prices the broker imports already give.
2. **Opt-in providers**, off by default, named by the instance owner, asked in order:
   1. a **fund company's own NAV file** where one exists (per-company adapter; its terms allow private use);
   2. **Avanza's unofficial JSON** (widest keyless Swedish coverage; no terms found; fragile).
   Not built in: Morningstar and Nasdaq (terms forbid automated capture), Yahoo (forbidden, and a currency bug),
   Nordnet and justETF (explicitly forbidden).
3. **Safeguards:** store the provider and the currency with every price, use a price only in the instrument's own
   currency, one request per instrument per call with a descriptive User-Agent and spacing, never redistribute.
4. **Backfill:** fetch a year at a time and keep the last price of each month.
5. **Licensed path** (not built): a bring-your-own-key provider for users who want licensed automation.

## Sources

- https://www.avanza.se/_api/search/filtered-search, https://www.avanza.se/_api/fund-guide/guide/{id},
  https://www.avanza.se/_api/fund-guide/chart/{id}/{from}/{to}?raw=true, https://www.avanza.se/_api/price-chart/stock/{id} (called);
  https://www.avanza.se/robots.txt; https://pypi.org/project/avanza-api/
- https://dnbam.com/se/vara-fonder/fonder, https://dnbam.com/se/allmanna-anvandningsvillkor, https://api.anevis-solutions.com/dnb/dnb.js,
  https://documents.anevis-solutions.com/robots.txt
- https://lt.morningstar.com/api/rest.svc/{key}/security/screener, https://lt.morningstar.com/api/rest.svc/timeseries_price/{key} (called),
  https://lt.morningstar.com/robots.txt; Morningstar terms: https://global.morningstar.com/en-ca/policies/terms-use,
  https://global.morningstar.com/sv/policyer/anvndarvillkor (clauses from search snippets; a bot wall blocked direct reading)
- https://api.nasdaq.com/api/nordic/search, https://api.nasdaq.com/robots.txt, https://www.nasdaq.com/legal
- https://query1.finance.yahoo.com/v1/finance/search, https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html
- https://markets.ft.com/data/searchapi/searchsecurities; archived FT copyright policy
  (https://webarchive.library.unt.edu/web/20151202163214/http://www.ft.com/servicestools/help/copyright)
- https://www.nordnet.se/faq/ovrigt/regler-foer-scraping-och-automatisk-datainsamling
- https://www.justetf.com/documents/justETF_general_terms_and_conditions.pdf
- https://stooq.com (bot check); https://www.pensionsmyndigheten.se/service/fondtorg (JavaScript app)
