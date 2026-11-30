# Watchfloor: is it mobile friendly, and does it load fast?

> Kept for the findings and their ids. The screenshots, raw measurements and capture scripts this report names were throwaway output on synthetic demo data and are not in the repo; re-run an audit to regenerate evidence.

Audit of `main` at `cc440c8` (includes UI rounds 1–3), 29 Nov 2026. Production build (`pnpm build`, started
with `AUTH_MODE=local`) on the synthetic demo seed (23 accounts, Jan 2013 → Nov 2026). Nothing in any repo was
changed; no real data and not the live instance.

## Verdict

**Mobile: good for reading, not yet comfortable for doing.** On a phone every page fits the screen (no
sideways scrolling on any page from 320 to 520 px, in Chrome and in Safari's engine), the layouts are designed
for it, and every chart answers a tap. What is missing is touch ergonomics: almost no button, link or field
reaches the 44 px a finger needs (most are 28–31 px tall), form fields make an iPhone zoom in when you tap them,
and two width ranges between phone and laptop break visibly (the top bar on tablets in portrait, the Overview on
foldables and small tablets).

**Performance: fast.** Lighthouse scores 100 on all 11 pages measured, mobile and desktop (phone on slow 4G:
content in 1.1–1.5 s, no layout shift, no blocking). A warm server answers most pages in 5–50 ms. Two things
are not fast: the first page after any save or import takes 2.5–2.9 s because the server recomputes everything
(and that grows in step with the data: about 20–27 s at ten times the demo), and the app sends everything
uncompressed (370 kB for a first visit that would be 120 kB).

## Fix list

Priority order within each group. Tag: **design** = a choice about how it looks or behaves (goes to the design
agent, owner reviews), **engineering** = no visible design choice.

### Mobile

**M1. Tap targets are too small everywhere. (design)**
At 390 px, 902 of 977 interactive elements across the 42 page states are under 44 px in their smaller
dimension, 847 under 32 px. At 768 and 1024 px it is 960 of 977. The primary ones:

| Control | Size (390 px) | Where |
|---|---|---|
| Menu links (Overview, Accounts, …) | 27–56 × 30 | `.nav a`: `padding-block: 6px`, 13 px text (`floor.css:142`, `:524`) |
| "+" add menu button, background switch | 28 × 28 | `.quick-button`, `.backdrop-toggle` (`floor.css:624`, `:749`) |
| Save, Preview, Approve, New account, Close month | 31 high | `.primary/.secondary/.ghost`: `padding: 6px 16px` (`entry.css:108`) |
| Entry sub-menu (Accounts, Enter value, …) | 30 high | `.entry-nav a` (`entry.css:9`) |
| Every text field and select | 30–31 high | `min-height: 30px` (`entry.css:41`); Planning inputs 24 high (`flow-plan-data.css:86`) |
| Range buttons 1Y 3Y 5Y | 30 × 30 | `.segments button` (`floor.css:161`, `:541`) |
| Remove row "×" | 28 × 22; delete milestone 16 × 18 | `.remove` |
| Tag chips | 22 high | `.chip` |
| "Details / Update / Review" in the source table | 50 × 26 | `.source-action` |
| Open/close a group in a table (BTC, Cash & bank) | 18 high | `.disclosure` |
| Group links, "Enter value / Import file" on account pages | 17–28 high | `.group-link`, `.quiet-link` |

Almost the only controls that pass are the account rows (44+ px on a phone). Fix: under `@media (pointer: coarse)` (so desktop keeps its
density) give buttons, fields, selects and menu links `min-height: 44px`, and give icon-sized buttons an
invisible 44 px hit area (`::after { inset: -8px }`) so their drawn size can stay. Needs a design pass because
rows get taller: the entry forms, the Planning inputs and the top bar are the places it shows.

**M2. Form fields zoom the page on iPhone, and some number fields get the wrong keyboard. (engineering)**
Every field and select on the entry screens and on Planning uses 13–14 px text (`entry.css:42`, `:60`;
`flow-plan-data.css:87`). iOS Safari zooms the page when a field under 16 px gets focus, and usually stays zoomed afterwards.
Fix: `font-size: 16px` for inputs, selects and textareas under `(pointer: coarse)`.
Keyboards: the value fields already ask for the decimal keypad (`inputmode="decimal"`, good), dates and months
use the native pickers (good). Missing: the ten Planning inputs and "Ownership %" are `type="number"` without
`inputmode="decimal"`; "Stale after … days" should be `inputmode="numeric"`; currency and symbol fields
(`SEK`, `TBTC`) should set `autocapitalize="characters" autocorrect="off" spellcheck="false"`; the single-field
forms can set `enterkeyhint="done"`. Known browser gap, not tested here: `type="month"` is a plain text box in
Firefox (also on Android) and desktop Safari, with no hint that it wants `2026-10`; add
`placeholder="YYYY-MM" pattern="\d{4}-\d{2}"`.

**M3. Top bar: the menu runs into the right-hand group on tablets in portrait. (design)**
From 721 px up to about 850 px with the DEMO tag, and 721–746 px on a real instance (no tag), "Planning" and
"Data" are drawn on top of the DEMO tag / the "+" button (by up to 60 px; 40 px at 768). Cause: the bar is a
three-column grid `minmax(0,1fr) auto minmax(0,1fr)` (`floor.css:125`) that centres the menu; the right group
(`white-space: nowrap`) is wider than its column and spills left. The two-row phone layout only starts at
720 px (`floor.css:504`). Fix: keep the two-row layout up to about 860 px, or lay the bar out as
`auto 1fr auto` with the menu left-aligned, and drop the seconds from the clock below 900 px. Affects iPad
portrait (768, 810, 820, 834) on the demo; on a real instance only 721–746 (iPad mini is 744).

**M4. Overview breaks between 521 and 650 px. (design)**
The phone rules stop at 520 px (`floor.css:517`) but the desktop layout of the History header needs about
650 px: from 521 to 650 the "Show the cost of…" control is drawn under the range buttons (overlap 128 px at
524, 12 px at 640); from 521 to 548 the "5 years" column of the change table is cut off by the tile, and up to
532 the page scrolls sideways by up to 12 px. Fix: raise the breakpoint of the chart-head and change-table
rules from 520 to about 660 px (or let `.chart-head` wrap). Affects foldables unfolded, 600 px tablets and
small phones held sideways (640 px).

**M5. Chart tooltip covers what you tapped; single months are hard to hit. (design)**
Tapping works on all 20 chart types × 2 phone widths (tooltip appears, stays inside the screen, goes away on a
tap outside; same in WebKit). But the tooltip is 254 px wide on a 308–338 px chart and opens at the finger
(`ChartTooltip.vue:24–25`), so it hides the selected column and most of the chart (image, panel 5). And a
column is 17 px wide at 1Y on the Overview, 8 px at 3Y and 5 px at 5Y on account pages, while dragging a finger
does nothing (`usePlot.ts:45` ignores touch moves). Fix: on touch, dock the detail in a fixed strip above or
below the plot instead of floating it, and let a horizontal drag scrub through the months
(`touch-action: pan-y` on the plot). The company charts (equity bridge, profit & loss) have no detail on tap at all, and none on hover either.

**M6. The fonts only exist on Windows. (design)**
`--sans: "Segoe UI Variable", "Segoe UI", Arial` and `--mono: "Cascadia Mono", Consolas, monospace`
(`floor.css:32–33`). Phones do not have these, and Macs normally do not either. An iPhone falls back to Arial and, for every figure in the app,
to Courier; Android to Roboto and Droid Sans Mono. The in-between weights (550, 620, 650) collapse to regular
or bold in Arial. The layout survives this: a re-run of all phone pages with Arial and Courier New, in Chrome
and in WebKit, found no new overflow. But it is not the look that was designed and reviewed. Fix: put the
platform fonts first (`system-ui, -apple-system, "Segoe UI Variable", …` and
`ui-monospace, "SF Mono", "Cascadia Mono", "Roboto Mono", Menlo, Consolas, monospace`), or ship one variable
web font for each role (about 30–100 kB each; today the app loads no fonts at all).

**M7. Text under 12 px. (design)**
At 390 px, 793 of 3 585 text elements are under 12 px. 10 px: timestamps in page heads (`.detail-status time`,
`floor.css:581`), the clock's time zone, every `.micro` hint (`flow-plan-data.css:191`), table headers of the
source table and the month grid. 11 px: chart axis labels (172 on 20 pages, `floor.css:551`), the second line
of every account row (institution, status, share), the unit after figures. 9.2–9.9 px: "SEK" after some
totals. At 768 px and up only the unit suffixes and two table headers remain. Fix: a 12 px floor on phones for
anything that carries information; 11 px only for the unit suffix.

**M8. Import preview of a recognised file overflows at 360 px. (engineering)**
The only sideways overflow in the audited flows: step 3 of a named import (Avanza fixture), the "Balances at
each month end" table (`table.entry-table`, headers `white-space: nowrap`, `entry.css:140`) pushes the page
20 px wide (28 px with phone fonts). Fine at 390. Fix: wrap that table in the existing `.table-scroll`, or let
its headers wrap.

**M9. The top bar scrolls away; long pages have no way back to the menu. (design)**
The bar is 75 px tall on a phone (two rows) and is not sticky. Pages are 1–3.6 screens long at 390 px (Data
3.0, import guide 3.6, bank and loan accounts 2.8, Tags 2.5). Options: make the menu row sticky (about 44 px
once M1 is done) and let the brand row scroll away, or a bottom tab bar on phones. A sticky bar costs chart
height, so this is a choice, not a defect.

**M10. A phone hides some columns with no way to see them. (design)**
Hidden under 520 px: the 5-year column of the Overview's change table; Units and Price in holdings (the page
says so); Share, Updated and the 12-month change on class pages; milestone names on the Overview chart. The
company statements (960 px wide in a 338 px frame), the month grid on Data and the format table in the import
guide scroll sideways instead; the first two have an edge fade and a sticky first column, the guide table has
no cue. Turning the phone sideways shows everything. Fix if wanted: a "more" row that expands, or the same
sideways scroll with a cue.

**M11. Smaller things. (design)**
- Account page head at 390 px: "Enter value" and "Import file" each break into two lines beside the timestamp.
- 1024 × 768 (tablet landscape): the Overview is built to fill one screen but has `min-height: 780px`
  (`floor.css:176`), so it is 866 px tall and scrolls by about 100 px.
- The phone opens the Overview on 1Y (wider screens on 5Y, `index.vue:45`). Intended; noted so nobody reports it.

### Performance

**P1. One account page values every account for every month. (engineering)**
Cold (first request after a server start, median of 3 starts, demo data): `/api/meta` 0.39 s, company account
0.46 s, cash flow 0.55 s, P2P account 0.91 s, but the bank, broker, crypto and physical account pages, every
class page and Data 2.4–2.9 s. The difference
(about 2.1 s) is `model.valuation(month)` running for all 167 months: `accountValuation()` (`model.ts:173`)
values the whole portfolio for a month to return one account, and the detail pages ask for every month
(`details.ts:215`, `:246`, `:404`; Data's coverage grid `dashboard.ts:185`), closed months included. With no
month closed (the state of an instance before its first close) the Overview is in the slow group too: 2.8 s
instead of 0.76 s. Fix: value one account at a time (the engine already works per account), use the published
close results for closed months where only totals are needed, and compute an account's history when that
account is asked for.

**P2. Every save throws the whole computed state away. (engineering)**
`plugins/db.ts:14` calls `invalidateReadModels()` after every successful non-GET request, including import
*previews* and inspections that store nothing, and `jobs/runner.ts:40` after each scheduled job. The next page
view then reloads all 30 tables twice (`loadSnapshot` + `loadValuationData`) and pays P1 again. So "save a
value, look at the account" costs 2.5 s today at demo size. Fix: do not invalidate on routes that do not write
(preview, inspect); after a real write rebuild in the background straight away so the next click finds it
ready; keep month valuations that the write cannot have touched (months before the earliest changed date).

**P3. The cold cost grows in step with the data; a few warm pages grow faster. (engineering)**
Synthetic load, ten times the demo (230 accounts, 19 430 values, 11 150 transactions; the demo has only 1 115
transactions, so a real instance with a few years of bank exports is closer to this than to the demo):

| | demo | 10× |
|---|---:|---:|
| Building the state (`/api/meta` cold) | 0.39 s | 2.6 s |
| Account, class, Data page cold | 2.4–2.9 s | 26–27 s (20 s with nothing closed) |
| Overview cold, months closed / nothing closed | 0.76 s / 2.8 s | 4.6 s / 20.7 s |
| Data API warm p50 | 12 ms | 505 ms |
| P2P account API warm p50 | 127 ms | 848 ms |
| Broker account page warm p50 | 53 ms | 521 ms |
| Accounts list API warm p50 | 11 ms | 66 ms |
| Data page HTML | 93 kB | 611 kB |
| Server memory, warm | 395 MB | 516 MB |

Cold is P1 and P2. The warm growth is linear scans inside loops: `accountValuation()` does
`.accounts.find()` per lookup (`model.ts:173`), `hasEvidenceIn()` scans every observation per account and
month (`model.ts:325`), `gapAccount()` and `sources.find(s => s.accounts.includes(info))` per account
(`dashboard.ts:156`, `:217`), full-table filters per account in `details.ts:141`, `:313`, `:468`. Fix: build lookup
maps once per model (month → account → valuation; a set of account|month keys with evidence; observations
grouped by account).

**P4. Nothing is compressed. (engineering)**
All 16–25 text responses per page come without `content-encoding`. A first visit to the Overview downloads
369 kB to show the page; gzipped it is about 123 kB (HTML 54 → 14 kB, CSS 64 → 14 kB, JS 259 → 95 kB). All
JS chunks together: 445 kB raw, 162 kB gzip, 143 kB brotli. Fix: `nitro: { compressPublicAssets: true }` in
`nuxt.config.ts` (pre-compressed `/_nuxt` files), and compress HTML and JSON in the reverse proxy (say so in
`docs/self-hosting.md`). An instance behind Cloudflare gets this from the edge; an instance run with
`pnpm local` or plain Compose does not. The Lighthouse scores above were reached without compression.

**P5. The background animation keeps the screen compositing, and reduced motion does not release its layers.
(design: default on phones; engineering: the bug)**
Measured over 20 s on Accounts (headless Chrome, so GPU work is done in software and is an upper bound):

| | moving | switched off |
|---|---:|---:|
| Frames drawn per second | 12–13 | 0.4–1 (the clock) |
| Main thread busy (phone, 4× slower CPU) | 1.0% | 0.4% |
| Desktop: compositor + GPU-process CPU in 20 s | 0.9 s + 1.3 s (about 11% of a core) | 0.1 s + 0.1 s |
| Painted layers; area on a 3× phone | 9; 40.7 megapixels | 4; 13.3 megapixels |
| Texture memory if fully drawn (upper bound) | 155 MB phone, 61 MB desktop | 51 MB / 16 MB |

The design goal holds: no script, no layout, the main thread stays idle. The cost is elsewhere: three clouds of
694 × 1148 px plus three counter-moving dot layers (`will-change`, `floor.css:85–89`) are redrawn 12 times a
second for as long as the page is visible, which on a phone means GPU memory and battery. Not measured on a
real phone. Options: start still on touch devices (the switch stays), or animate one cloud, or fade opacity
only.
Bug: under `prefers-reduced-motion` the rule `will-change: auto` (`floor.css:106`) loses to the more specific
`.dot-field:not(.still) .dot-cloud` (`:85`), so the animation stops but all 9 layers stay (measured: same
40.7 megapixels as when moving). Fix: put the animating rule inside
`@media (prefers-reduced-motion: no-preference)`.

**P6. Three warm responses are recomputed on every request. (engineering)**
`/api/overview` 139 ms (p95 148), physical-asset account 305 ms (p95 357), P2P account 127 ms; the Overview
page itself 152 ms. Every other API route is 4–51 ms. The Overview rebuilds 167 months of history and two forecasts
(24 and 240 months, `dashboard.ts:72–75`) per request; ten simultaneous requests take 1.3 s because the server
is single-threaded. Fix: cache each page's result on the model, as `flows.ts:41` already does for cash flow.

**P7. Pages carry data they do not show. (engineering)**
The Overview HTML is 53 kB, of which 42 kB is the embedded data for all 167 months although a phone shows 12
and a desktop 60. The Data page sends every account × every month (93 kB; 611 kB at 10×) and shows one year.
Fine today; send the visible range and fetch longer ranges when asked.

**P8. One stylesheet for every page. (engineering)**
`entry.DrH4ZEc0.css` is 63.6 kB (14 kB gzip), blocks first paint (Lighthouse: 370–430 ms on slow 4G) and
79–90% of it is unused on any one page, because all six page sheets are registered globally in
`nuxt.config.ts` (`css: [...]`). Fix: keep `floor.css` global, import the page sheets from their pages so Nuxt
splits them. JS needs nothing: the 223 kB entry chunk (82 kB gzip) is the normal Vue + Nuxt base, pages are
0.5–55 kB each, no web fonts, no images.

**P9. Small. (engineering)**
- `favicon.svg`, icons and the manifest are served `no-store` and fetched again on every navigation (1.5 kB
  each time); give public files `private, max-age=86400`.
- Pages cannot use the browser's back/forward cache (`Cache-Control: no-store` on HTML), so Back re-renders from
  the server. Deliberate for a finance app; listed so it is a decision.
- After load Nuxt prefetches the chunks of every linked page: 8–17 requests, 66–169 kB uncompressed. Harmless
  on Wi-Fi; P4 makes it a third of that.
- Every GET runs the fingerprint query (28 `count(*)` and 4 `max()`, `snapshot.ts:56`): 6 ms at demo size, 10 ms
  at 10× on PGlite. Not a problem now; on Postgres with large tables check it once.
- The bundler warns that `packages/market/src/decimal.ts` uses BigInt literals with an `es2019` target.

## Evidence

### Mobile: what was checked

42 page states (30 pages plus the "+" menu, the New account dialog in two states, value entry for a wallet and
a multi-currency account, the import wizard: CSV column step, CSV preview, recognised-file match step and
preview, SIE step; a source dialog on Data; Accounts with the zero rows open) at 360×800, 390×844, 768×1024,
1024×768 with touch emulation, plus 1440×900 as the baseline. Then 45 device widths from 320 to 1366 px on
13 pages, with finer steps (4–8 px) over 320–520 on all 13, 500–720 on the Overview and 700–900 on the top
bar; a re-run of the phone widths with phone fallback fonts; and that again in WebKit.

| Check | Result |
|---|---|
| Sideways overflow (`scrollWidth` − viewport) | 0 on 167 of 168 touch states; +20 px on the recognised-import preview at 360 (M8). 320–520 px: clean on all 13 swept pages. 521–532 px: Overview +1 to +12 px (M4) |
| Collisions between designed widths | Top bar 721–850 px (M3); Overview History header 521–650 px (M4) |
| Tap targets ≥ 44 px | 75 of 977 at 390 px, 17 of 977 at 768 px (M1) |
| Text ≥ 12 px | 78% at 390 px; nearly all at 768 px and up (M7) |
| Hidden content | See M10; nothing is lost at 768 px and up |
| Sticky header | Not sticky; 75 px tall on phones; pages up to 3.6 screens (M9) |
| Charts readable | Yes: axis labels 11 px, plots 136–300 px tall, legends wrap |
| Charts on touch | 40 of 40 taps show a tooltip inside the screen and dismiss it, Chrome and WebKit; no hover-only content. Tooltip placement and column width: M5 |
| Forms and keyboard | Native date/month pickers, decimal keypad on value fields; 14 px text triggers iOS zoom, some number fields lack `inputmode` (M2). The New account dialog is 667–683 px tall, scrolls inside itself (`overflow: auto`, `max-height: calc(100% - 36px)`), so its fields stay reachable above a keyboard |
| Viewport | `width=device-width, initial-scale=1`; pinch zoom is not blocked |
| Background animation | See P5 |

### Performance: Lighthouse 13.6, median of 3 runs

Mobile preset: simulated slow 4G, 4× CPU slowdown. Desktop preset: simulated cable. Server on the same machine,
so server time is as on localhost; uncompressed transfer (P4).

| Page | Mobile | LCP | CLS | TBT | Desktop | LCP | CLS | TBT | Requests | Transferred | JS | CSS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Overview | 100 | 1.35 s | 0 | 0 ms | 100 | 0.32 s | 0 | 0 ms | 19 | 439 kB | 299 kB | 80 kB |
| Accounts | 100 | 1.21 s | 0.002 | 21 ms | 100 | 0.28 s | 0 | 0 ms | 24 | 500 kB | 375 kB | 80 kB |
| Class: brokerage | 100 | 1.21 s | 0.002 | 0 ms | 100 | 0.28 s | 0 | 0 ms | 21 | 467 kB | 355 kB | 80 kB |
| Account: broker | 100 | 1.21 s | 0.002 | 0 ms | 100 | 0.29 s | 0 | 0 ms | 26 | 549 kB | 435 kB | 80 kB |
| Account: bank | 100 | 1.21 s | 0.002 | 0 ms | 100 | 0.28 s | 0 | 0 ms | 26 | 547 kB | 435 kB | 80 kB |
| Account: company | 100 | 1.20 s | 0.002 | 0 ms | 100 | 0.29 s | 0 | 0 ms | 26 | 537 kB | 435 kB | 80 kB |
| Cash flow | 100 | 1.06 s | 0.002 | 70 ms | 100 | 0.29 s | 0 | 0 ms | 19 | 398 kB | 299 kB | 80 kB |
| Planning | 100 | 1.21 s | 0.002 | 0 ms | 100 | 0.28 s | 0 | 0 ms | 19 | 413 kB | 299 kB | 80 kB |
| Data | 100 | 1.51 s | 0.002 | 0 ms | 100 | 0.36 s | 0 | 0 ms | 29 | 580 kB | 400 kB | 80 kB |
| Enter value | 100 | 1.35 s | 0.002 | 6 ms | 100 | 0.33 s | 0 | 0 ms | 30 | 543 kB | 397 kB | 80 kB |
| Import file | 100 | 1.35 s | 0.002 | 11 ms | 100 | 0.33 s | 0 | 0 ms | 29 | 549 kB | 400 kB | 80 kB |

"Requests" and "Transferred" include what Nuxt prefetches for other pages after load. To show the page itself:
6–10 requests, 313–422 kB. A repeat visit loads 16 files, 14 from cache, 55 kB over the wire (the HTML, which
is never cached). Moving between pages inside the app is one API request: Overview → Accounts took 86 ms.
What Lighthouse still lists on every page: unused CSS (65–69 kB), unused JS (74–142 kB, mostly prefetched
chunks), render-blocking CSS, no back/forward cache.

### Performance: bundle

| | Raw | gzip | brotli |
|---|---:|---:|---:|
| All JS (23 chunks) | 445 kB | 162 kB | 143 kB |
| Base chunk (Vue, router, Nuxt, top bar, shared chart code) | 223 kB | 82 kB | 72 kB |
| Largest page chunks: account pages / import wizard / Overview / guides text | 56 / 34 / 23 / 21 kB | 15 / 10 / 9 / 8 kB | |
| All CSS (2 files) | 80 kB | 18 kB | 16 kB |
| Fonts, images | none (three icons) | | |

On the Overview 49% of the base chunk and 79% of the stylesheet go unused (Chrome coverage, one visit with a
scroll through the page). Per-file list: `data/bundle-sizes.txt`, `data/page-weight.json`.

### Performance: server (production build, PGlite, loopback; ms)

Cold = first request after a server start, median of 3 starts (10×: one start). Warm = 20 requests in a row.

| Route | demo cold | warm p50 | p95 | nothing closed: cold | p50 | 10× cold | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `/api/meta` | 395 | 6 | 8 | 391 | 7 | 2 565 | 10 | 11 |
| `/api/overview` | 758 | 139 | 148 | 2 769 | 130 | 4 555 | 214 | 227 |
| `/api/accounts` | 843 | 11 | 14 | 793 | 12 | 7 444 | 66 | 76 |
| `/api/accounts/cash` (class) | 2 722 | 26 | 31 | 2 488 | 27 | 26 962 | 212 | 226 |
| `/api/accounts/acc_spending` (bank) | 2 627 | 15 | 17 | 2 458 | 13 | 26 855 | 62 | 69 |
| `/api/accounts/acc_isk` (broker) | 2 511 | 47 | 54 | 2 468 | 51 | 26 768 | 290 | 314 |
| `/api/accounts/acc_konsult` (company) | 461 | 20 | 22 | 475 | 15 | 2 880 | 56 | 63 |
| `/api/accounts/acc_exchange` (crypto) | 2 494 | 27 | 33 | 2 478 | 30 | 26 547 | 134 | 142 |
| `/api/accounts/acc_p2p` | 913 | 127 | 140 | 905 | 120 | 8 878 | 848 | 904 |
| `/api/accounts/acc_rigs` (physical) | 2 700 | 305 | 357 | 2 867 | 301 | 27 394 | 282 | 378 |
| `/api/cashflow` | 545 | 12 | 17 | 489 | 12 | 3 075 | 67 | 79 |
| `/api/planning` | 484 | 6 | 8 | 502 | 7 | 5 943 | 11 | 12 |
| `/api/planning/projection` | 496 | 9 | 12 | 526 | 8 | 4 000 | 13 | 14 |
| `/api/data` | 2 481 | 12 | 16 | 2 433 | 11 | 26 408 | 505 | 543 |
| `/api/entry/context` | 848 | 18 | 20 | 878 | 10 | 845 | 21 | 23 |
| Page `/` (HTML) | 943 | 152 | 191 | 2 870 | 147 | 4 812 | 224 | 435 |
| Page `/accounts` | 1 156 | 25 | 29 | 944 | 21 | 7 306 | 202 | 244 |
| Page `/accounts/acc_isk` | 2 865 | 53 | 65 | 2 666 | 49 | 25 858 | 521 | 849 |
| Page `/data` | 2 858 | 27 | 29 | 2 570 | 23 | 22 191 | 584 | 649 |

Server memory: 280 MB after start, 395–504 MB warm on the demo, 516–540 MB at 10×. Ready 1.2 s after start.
All routes and the fourth scenario (10× with nothing closed): `data/tables.md`, `data/api-bench.json`.

## Not measured

- **Real phones.** Everything ran in desktop Chrome's phone emulation and in Playwright's WebKit build on
  Windows. Not verified on a device: the on-screen keyboard, the iOS focus zoom (M2 rests on known Safari
  behaviour and the measured 14 px), real font rendering (M6 was approximated with Arial and Courier New), safe
  areas, and the battery and GPU cost of the background (P5 is headless software compositing).
- **Postgres.** All server numbers are PGlite, the in-process database of `pnpm demo` / `pnpm local`.
  Production uses Postgres; loading the tables should be faster there, the 2.1 s of valuation is JavaScript
  and should be the same.
- **The live instance and its network path** (tunnel, Cloudflare compression and caching). Lighthouse's
  network was simulated and the server was on loopback.
- **Write paths**: how long an import, a save or a month close takes was not timed, only the read that
  follows.
- **A saved Chrome trace file.** The trace was collected and its frame, paint and raster events counted
  (`data/backdrop-cost.json`); the trace itself was not kept. GPU memory was not read from the browser; the
  figures are layer areas (an upper bound).
- 10× cold times are one start per route, not a median. Contrast, screen readers and keyboard-only use were
  outside this audit.

## Files

- `summary.png`: the five views above.
- `screens/`: full-page screenshots, `<page>-<viewport>.png` (viewports 360, 390, 768, 1024L, 1440);
  `phonefont-*` with phone fallback fonts; `webkit-*` in WebKit; `sweep-*` the first failing width per page.
- `data/`: `mobile.json` and `mobile-summary.json` (every measurement per page and viewport),
  `width-sweep.json` and `sweep-*.json`, `lighthouse.json` and `lighthouse/*.html` (full reports),
  `page-weight.json`, `bundle-sizes.txt`, `api-bench.json`, `backdrop-cost.json`, `backdrop-layers.json`,
  `chart-hit-widths.txt`, `tables.md`, run logs.
- `tools/`: the scripts that produced them; each file's header says how to run it. They need a built clone of
  the repo (`WF_ROOT`) and the app running on the demo seed.

Side effects on this PC: a scratch clone and Lighthouse install under the agent's scratch folder, Playwright's
WebKit build added to the shared Playwright browser cache (62 MB). A Chromium test window was opened by mistake
for a few minutes during setup and closed; the everyday Chrome was not used.
