# @watchfloor/market

FX and price history for revaluing months (plan §5.2: "the latest Riksbank fix
on or before cutoff, ECB/Frankfurter as fallback, provider recorded"). The
package has no dependencies. It uses the built-in `fetch`, and every client
takes an injected `fetch`, `sleep` and `now`, so tests replay recorded
responses and never touch the network.

Rates and prices are decimal strings. JSON numbers keep their exact source
text, and divisions use BigInt arithmetic rounded to 10 decimals.

## Types

- `FxQuote`: `date`, `fromCurrency`, `toCurrency`, `rate`, `provider`
  (`riksbank | ecb | frankfurter`), `direction` (`direct | inverted | cross`),
  optional `seriesId` and `via`. `rate` is `toCurrency` per one `fromCurrency`,
  the same convention as the domain `FxRate`.
- `PriceQuote`: `date`, `base`, `quote`, `price`, `provider`, `source`.
- `FxProvider`: `fetchRates({ currencies, target, from, to })` returns
  `currency → target` quotes.

## Riksbank SWEA (`RiksbankClient`)

Base URL `https://api.riksbank.se/swea/v1`.

| Method | Endpoint | Result |
|---|---|---|
| `listSeries()` | `GET /Series` | All series, cached per client |
| `listFxSeries()` | (filter) | Group 130 `SEK<CUR>PMI` series with `currency`, incl. closed ones (e.g. pre-euro currencies) |
| `observations(id, from, to)` | `GET /Observations/{id}/{from}/{to}` | `{ date, value }[]`, sorted; 204/404 = empty |
| `fxRates(cur, from, to, 'toSek')` | same | `CUR → SEK` as published (`direct`) |
| `fxRates(cur, from, to, 'fromSek')` | same | `SEK → CUR` = 1 / published (`inverted`) |

- **Units:** each series gives SEK per one unit of the currency. JPY and other
  small units are also per one unit, not per 100.
- **Rate limits:** anonymous use allows only a few calls per minute. Without a
  key, requests are spaced 12.5 s apart. An `apiKey` (sent as
  `Ocp-Apim-Subscription-Key`, 200 calls per minute) cuts the spacing to
  350 ms.
- **Retries:** a 429 waits for `Retry-After` (or the "Try again in N seconds"
  message) and retries up to `maxRetries` (default 3). A wait longer than
  `maxWaitMs` (default 120 s) fails fast instead.
- **Call budget:** one call per currency and range, so backfilling five years of
  SEK crosses for a handful of currencies stays within the anonymous limit.

## ECB and Frankfurter (`FrankfurterClient`, `EcbClient`)

Both read EUR-based ECB reference rates and cross them to the target:
`CUR → SEK` = (SEK per EUR) / (CUR per EUR), with `direction: 'cross'` and
`via: 'EUR'`. EUR itself is `direct`.

- **Frankfurter:** `GET https://api.frankfurter.dev/v1/{from}..{to}?base=EUR&symbols=…`.
  No key and self-hostable. The response may start at the fixing day before
  `from`.
- **ECB Data Portal:** `GET https://data-api.ecb.europa.eu/service/data/EXR/D.{CUR+…}.EUR.SP00.A?startPeriod=…&endPeriod=…&format=csvdata`.
  The client reads `CURRENCY`, `TIME_PERIOD` and `OBS_VALUE`.

`fetchFxWithFallback([riksbank, frankfurter, ecb], request)` asks the providers
in order, currency by currency, and keeps the first one that returns rows. Each
quote records its provider. `coverage` lists the provider used, or the error
from each provider, per currency.

`createFxProviders({ fetch, sleep, now, riksbankApiKey, order })` builds the chain
(default Riksbank, Frankfurter, ECB) sharing one injected fetch and clock.
`isFiatCurrency(code)` checks a code against the runtime's ISO 4217 list, so crypto tickers
and instrument symbols are not sent to FX providers.

## Kraken OHLC archives (`parseKrakenOhlcCsv`)

Kraken's REST OHLC endpoint returns only the last 720 candles. The
downloadable OHLCVT archive has the full history: one headerless CSV per pair
and interval, named like `XBTEUR_1440.csv`, with columns
`time,open,high,low,close,volume,trades` and `time` in Unix seconds (UTC).

- **Pair:** taken from `pair` or `fileName`. Legacy codes are normalised: XBT
  and XXBT → BTC, XDG → DOGE, and the Z prefix is dropped from fiat (ZEUR →
  EUR).
- **Daily closes:** `dailyCloses` holds the close of the last candle that opens
  on each UTC day. Any interval works; 1440 is the natural choice.
- **Bad rows:** they become warnings. A tolerated header row is skipped. The
  size limit is 256 MiB.

## Fund and ETP prices by ISIN (`funds.ts`, `instruments.ts`)

Opt-in only (D-0034, `research/2026-11-30-fund-prices.md`): neither source is an official, licensed API, so the
web app calls them only when the instance names them in `WATCHFLOOR_PRICE_PROVIDERS`.

- `InstrumentPriceProvider.fetchPrices({ isin, currency, name?, from, to })` returns daily `PriceQuote`s in the
  instrument's currency, oldest first (`source`: `nav` or `close`). An ISIN the provider does not have gives `[]`.
- `DnbAmNavClient` (`dnb-am`): a fund company's own daily NAV report,
  `https://documents.anevis-solutions.com/dnb/<ISIN>-webreport.json` (price chart `[["YYYY-MM-DD", nav], …]` and
  its currency). An ISIN it has no report for answers 403 or 404: no prices.
- `AvanzaClient` (`avanza`): ISIN → order book by the site search (`POST /_api/search/filtered-search`); a fund's
  NAV from `fund-guide/chart/<id>/<from>/<to>?raw=true` (its currency checked in `fund-guide/guide/<id>`), anything
  else the daily close of the listing in the instrument's currency (`price-chart/stock/<id>?…&resolution=day`).
  Requested a year at a time, so long ranges stay daily; days are Stockholm days.
- Both space requests 1 s apart and send a descriptive User-Agent. `createInstrumentPriceProviders(ids, http)`
  builds the named ones in order. `isIsin` checks the check digit; `monthEndAndLatest` keeps the last quote of each
  month. `PoliteHttp.postJson` is the POST twin of `get`.

## Month-end selection (`select.ts`)

- `latestOnOrBefore(items, date)` returns the latest item dated on or before
  `date`.
- `monthEndFixes(items, { from, to } | monthEnds[], { maxAgeDays })` returns,
  per month end, the fix, its age in days and a `missing` flag. A fix older than
  `maxAgeDays` (default 7, enough for Christmas and Easter) counts as missing,
  so the close marks the month incomplete instead of using a stale rate.
- `groupByPair(quotes)` groups quotes by `from/to`. `monthEnds(from, to)` lists
  the month ends in a range.

## Known gaps

- There is no persistence or caching here. The web app's jobs (`apps/web/server/jobs`)
  store quotes in the `fx_rate` and `price` tables.
- Riksbank weekend and holiday gaps are filled only by the on-or-before rule.
- No crypto price API client is included; Kraken archives cover the history.
  CoinGecko and CryptoCompare are listed in `research/2026-11-26-data-sources.md`.
- Fund and ETP prices come only from the two opt-in clients above; no licensed (keyed) price API is included.

```sh
npx vitest run                     # in packages/market
npx tsc --noEmit -p packages/market  # from the repo root
```
