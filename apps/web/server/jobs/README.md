# Market-data jobs

FX history and crypto prices for revaluing months (plan §5.2), run inside the web process until the M4 worker
exists. Job bodies (`fx.ts`, `kraken.ts`) take the database and injected providers and know nothing about HTTP,
so they move to the worker unchanged.

| Route | Does |
|---|---|
| `GET /api/jobs` | Last 20 runs (kind, state, trigger, result counts) and the scheduler state |
| `POST /api/jobs/fx-backfill` | Every fiat currency in use (pockets, non-position observations, movements, instrument quote units, price units) into the base currency, from the first day of the month of the earliest observation or movement to today. Runs in the background; returns the run |
| `POST /api/jobs/fx-refresh` | Same, from a week before the latest stored fix per currency |
| `POST /api/jobs/price-backfill` | Fund and ETP prices (D-0034) from the providers in `WATCHFLOOR_PRICE_PROVIDERS`, for every instrument a position row holds whose symbol is an ISIN: daily prices from the month it was first held to today (or the month it was last held), the last price of each month stored in `price` with the provider's id. 409 when no provider is named. Background; returns the run |
| `POST /api/jobs/price-refresh` | Same, from a week before the latest stored price per instrument and provider |
| `POST /api/jobs/kraken` | `{ fileName, content (base64), pair? }`: a Kraken OHLCVT archive (`XBTEUR_1440.csv`) → daily closes in `price`, provider `kraken`. Matched to crypto instruments by symbol; one is created when none exists |

- **Providers:** Riksbank SWEA first, then Frankfurter, then the ECB Data Portal, per currency
  (`@watchfloor/market` `createFxProviders` and `fetchFxWithFallback`). Each `fx_rate` row records its provider.
  Riksbank publishes SEK crosses only, so another base currency falls through to the ECB-based providers.
- **Idempotent:** a fix already stored for the same pair, provider and date (or a price for the same instrument,
  unit, provider and date) is skipped; the first stored value is kept. Re-running inserts nothing.
- **Runner** (`runner.ts`): one run per family (FX, Kraken) at a time; a second request returns the running job.
  Runs are kept in memory. The read models are invalidated when a run ends.
- **Scheduler** (`scheduler.ts`, started by `plugins/jobs.ts`): checks every ten minutes and starts one FX
  refresh per day after `WATCHFLOOR_FX_REFRESH_AT` in the instance timezone, and a price refresh with it when a
  price provider is named. Safe with **one web replica**:
  with two, both would call the providers, but rows would still not be duplicated. At M4 the worker container
  takes over scheduling and this plugin is switched off (`WATCHFLOOR_SCHEDULER=0`).
- **Prices by hand:** `GET /api/instruments` and `POST /api/instruments/:id/prices` (`server/write/prices.ts`) list
  held instruments with their newest price and store a price entered by hand (provider `manual`).
- **Network:** these are the only server calls to the internet besides Cloudflare Access keys. Anonymous
  Riksbank use is spaced 12.5 s per call; a backfill of a handful of currencies takes about a minute.

| Variable | Default | Effect |
|---|---|---|
| `WATCHFLOOR_SCHEDULER` | on in production unless the demo dataset is served; off otherwise | `1`/`0`: daily FX refresh in this process |
| `WATCHFLOOR_FX_REFRESH_AT` | `17:30` | Local time (`HH:MM`, instance timezone) after which the daily refresh runs |
| `WATCHFLOOR_RIKSBANK_API_KEY` | unset | Riksbank subscription key (200 calls per minute instead of the anonymous limit) |
| `WATCHFLOOR_PRICE_PROVIDERS` | unset (off) | Comma-separated price providers for funds and ETPs, asked in order: `dnb-am`, `avanza`. Unofficial sources: see D-0034 before turning them on |

Tests (`test/jobs.test.ts`) inject a recorded fetch and a no-op sleep through `configureMarket`.
