# Watchfloor design concept

Date: 2026-11-26. Status: direction accepted (D-0005); **revision 2** answers the owner's feedback
and is input to plan v3. All data in the mockups is synthetic and generated from a fixed seed: one
invented person whose numbers agree across all five pages.

Sections 1–14 are the original concept. Where revision 2 changes something, the section says so and
points to **Revision 2** below, which wins on any conflict.

## Files

| File | What it is |
|---|---|
| `design/mockup-overview.html` | Overview ("main floor"), revision 2: hero chart with projection, figures strip, attention rail. |
| `design/mockup-account.html` | Account detail for a broker ISK: value history, holdings, transactions, source and freshness, ISK tax estimate. |
| `design/mockup-company.html` | Private company detail: equity bridge, balance sheet and P&L by month, how book equity enters net worth. |
| `design/mockup-cashflow.html` | Cash-flow layer: income against spending per month, savings rate, categories, what feeds the projection. |
| `design/mockup-planning.html` | Planning: assumptions, baseline against one scenario, independence date. |
| `design/mockup-wall.html` | Forwards to `mockup-overview.html#wall`. Wall mode is a mode of the Overview, not a second page. |
| `design/src/`, `design/build.mjs` | Sources. The five mockups are **generated**: each `src/<page>.html` gets the shared `base.css`, `base.js` (persona, chart component, shell) and `shell.html` inlined by `node design/build.mjs`. Edit the sources, never the generated files. |
| `design/render.mjs` | Renders `design/screenshots/*.png` with headless Chromium (needs `playwright-core`, see the file header). |
| `design/screenshots/*.png` | `overview`, `overview-hover` (a projected month), `overview-more` (drawer and all sources open), `overview-light`, `overview-privacy`, `wall` (1920×1080), `phone` (390×844), `account`, `company`, `cashflow`, `planning` (1440 wide, full page). |

Every mockup is a single self-contained HTML file that opens straight from disk; the top bar links
them to each other and carries theme and privacy along.

URL flags (combine with commas). All pages: `#privacy`, `#light`. Overview: `#wall`, `#range=12|36|60`,
`#noproj`, `#noflags`, `#total`, `#table`, `#more`, `#sources`, `#focus=2027-05`. Account:
`#range=12|36|60`, `#table`. Company: `#bridge=life`. Cash flow: `#range=12|24|36`, `#div`, `#table`.
Planning: `#nominal`, `#table`. Keys: `P` privacy, `T` theme, `W` wall (Overview), `←` `→` step
through a focused chart.

## Revision 2 (2026-11-26)

Owner feedback on revision 1: "I like it. A bit busy maybe, but otherwise alright. Would be cool with
some projections too." Also asked for: a detailed look inside each account or asset type (an ISK and
its holdings; a company's balance sheet line by line and its P&L), personal income and spending in
the app (wealth first, a cash-flow layer, not budgeting), and life milestones on the time axis.

### R1. What changed on the Overview

| | Revision 1 | Revision 2 |
|---|---|---|
| Panels on screen by default | 9 (four tiles, hero, health board, allocation, movers, action queue) plus a filter row and a ticker | **4**: hero, one figures strip, attention, allocation |
| Top bar | 7 destinations | **5**: Overview, Accounts, Cash flow, Planning, Data |
| Sources | all 9 listed, and the same problems listed again in the action queue | only the ones that need a hand; "7 sources are fresh" is one folded line |
| Movers, reference rates | always shown | in a drawer, one click, closed by default; the strip scrolls only on the wall |
| Chart controls | a separate filter row | in the hero header: range, Projection switch, Milestones switch, total and table as icon buttons |
| Hero figure | sum of assets | **net worth** (assets minus liabilities) |
| Future | none | projection with a scenario range, on by default, one switch to hide |

Nothing was deleted, only moved one click away. The control-room identity is unchanged: one dominant
display, big figures around it, a status board that says what needs a hand, a time stamp on
everything.

### R2. Decluttering rules

These are rules for every page, not a one-off tidy-up.

1. **One question per panel, four panels on the first screen.** A fifth needs to replace one.
2. **Say it once.** A source that needs a login appears in one place with one button. The old health
   board and action queue are one "Needs attention" panel.
3. **Healthy things fold.** What is fine is counted in one line ("7 sources are fresh"); what is not
   fine is listed. The headline (share of value within its freshness target) stays.
4. **Detail is one click away, never two.** Drawer, fold or the page the figure links to. Every
   figure on the Overview is a link to the page that explains it.
5. **Controls live with what they control**, in that panel's header. No global filter row.
6. **A key lists only what is on screen.** The month-status key shows the states present in the
   visible range (five entries at 1Y, seven at 5Y).
7. **Direct labels are rationed:** the open month, the low point, and the three ends of the
   projection. Everything else is axis, tooltip or table.
8. **Rows, not boxes.** Five figures share one strip with hairline dividers instead of five bordered
   tiles; statements are tables with section headings, not cards.
9. **Five destinations.** Accounts holds every account, company and physical asset (detail pages hang
   off it); Data holds connectors, imports and the monthly close. The phone tab bar is the same five.

### R3. Projection

- **Where:** the same columns continue to the right of a solid "Today" line. History range sets the
  horizon: 1Y shows 6 projected months, 3Y shows 12, 5Y shows 24. Planning uses the same component by
  year, to 2040.
- **Marks:** projected months use the same hue per class, mixed 60 % toward the surface
  (`--proj-mix`), so they read as the lighter twin of the solid history beside them. Stack order is
  identical. No dashes, no outlines.
- **Scenario range:** a pale band from the last actual column, between a named downside and upside
  case, with a hairline on each edge. It is labelled with its cases and carries **no probability**
  (deterministic plan; Monte Carlo is later). The demo cases: downside = equities 3 %, crypto −12 % a
  year, spending +10 %; upside = equities 8.5 %, crypto +15 %.
- **Labels:** three direct labels at the right edge (Upside, Baseline, Downside) with net worth.
  They replace a legend for the projection.
- **Tooltip on a projected month:** baseline net worth, the range, every class, the loan, and the
  split "saved from income" against "growth on balances".
- **Feeds:** opening balances from the latest values, the monthly surplus from the cash-flow layer
  (trailing 12 complete months, each figure overridable), returns per class, planned events from
  milestones. A run is pinned to its close, flow window and assumption version.
- **Toggle:** the Projection switch (`#noproj`). Off, the chart is the plain history and the y-axis
  tightens to it.
- **Colour check, stated plainly:** the muted steps were run through the `dataviz` validator as if
  they were a palette of their own and do **not** pass (dark: adjacent CVD ΔE 8.0, normal-vision
  ΔE 11.5 against a floor of 15, worst pair P2P against companies; light: 9.7 and 11.7). That is
  accepted because they are a de-emphasised copy, not a second palette: identity comes from the
  unchanged stack order next to the solid columns, the 2 px gaps, the tooltip and the table view.
  If the owner finds projected classes hard to tell apart, the fallback is one neutral column per
  projected month with the class split in the tooltip (the "total" button already shows that form).

### R4. Month status, gaps and liabilities (plan §7 follow-ups)

Month-status track under each column:

| State | Mark | Meaning |
|---|---|---|
| Backfilled | dim bar | rebuilt from an import |
| Closed | mid bar | reconciled and signed off |
| Open | ink bar | month to date |
| Unknown in part | hollow bar | no evidence for an account that month (demo: no P2P statement, Mar–Apr 2022) |
| Incomplete | amber bar (status colour, with the word in key and tooltip) | a price or FX rate is missing, the component is left out (demo: no USD/SEK rate, Jul 2026) |
| Revised | dot under the bar | a superseding revision since the last visit (demo: Mar 2026) |

- A month with a hole also gets a small **hatched cap** on its column: "there is more here, amount
  not known". The hole is never drawn as zero and never estimated.
- **Comparisons are withheld** against a holed month: the tooltip says "not compared" instead of a
  month-on-month change, in both directions.
- **Liabilities** stack below the baseline in neutral grey, one axis. A short ink **tick** on every
  column marks net worth (assets minus liabilities). The demo persona has a student loan (310 000
  falling to 156 600). The hero figure, the deltas and the labels are net worth; allocation is share
  of assets, with the loan and net worth as two closing rows.
- The same "above, below, tick" idiom is reused for cash flow (income above, spending below, saved
  as the tick) and company P&L (revenue above, costs below, result as the tick), so the reader learns
  it once.

### R5. Milestones

- A lane above the plot holds one small **flag** per life event, at its month: filled for past
  events, hollow for planned ones (which sit in the projected part).
- Labels are shown where they fit, in at most two rows; a flag never loses its place to make room
  for a label. Every month's tooltip names its milestone, and the drawer lists all of them with a
  note. One switch hides the lane.
- A milestone can carry money or not. "Motorcycle licence" is an **investment in yourself**: its
  cost is spending and it adds nothing to net worth. "Motorcycle" (planned) moves 110 000 out of
  cash and 95 000 into physical assets on its month in the projection. "Loan repaid" and
  "Independence" on the Planning page are **derived** milestones the plan places itself.

### R6. New pages

**Account detail** (`mockup-account.html`, a broker ISK). Value by month as columns in the class
colour with cumulative money put in as a line on the same axis, so the gap is the return. Holdings
table (units, price, value, share with a bar, return) that sums to the account value. Recent
transactions, with own-account deposits marked as linked transfers. A "this year" identity (opening +
money in + return = now). Source and freshness: connector, read-only status, last sync, limit,
consent expiry, valuation mode, snapshot completeness, how much history is backfilled. ISK tax
estimate with every input visible and yearly inputs tagged; **the rate and tax-free amount in the
mockup are placeholders**, and a missing input withholds the estimate.

**Company detail** (`mockup-company.html`). Figures strip, then the **equity bridge** as a waterfall
(opening equity + shareholder contributions + result − dividends = closing), switchable to "since
founding" where losses are their own term. Beside it, how book equity enters net worth: equity ×
ownership = counted amount, its share of the class and of net worth, and other views (after-tax
payout estimate, owner loans, guarantees) that are shown but never added. **Balance sheet by month**
in sections (fixed assets, receivables, cash and bank; share capital, shareholder contributions,
accumulated losses, result for the year; liabilities) with totals that tie. **P&L by month** as a
chart and a table. Every line opens into its ledger accounts and every amount into its postings; one
line and one cell are shown open as the hint.

**Cash flow** (`mockup-cashflow.html`). Take-home income above the baseline, spending below, saved
as the tick; savings rate as a second chart with its own axis and a 12-month rolling line (never a
dual axis). Seven fixed categories as plain bars. "Where the saving landed" ties the flow back to
wealth (brokerage, crypto, loan principal, cash) and states how many own-account transfers were
matched and left out. "Feeds the projection" shows the trailing-12-month averages beside the figures
the plan uses. A month whose transactions are incomplete is marked and its savings rate withheld,
while its net worth stays valid. Dividends from the owner's own companies are **not counted as
income by default** (they move value already in net worth); one switch counts them.

**Planning** (`mockup-planning.html`). Assumptions on the left, each with its value and where it
came from (cash flow, preset, contract, register, yours); the scenario's changed input is marked.
The column chart by year with the scenario range, the scenario as a line, the independence target
as a rule, and derived milestones. Today's money or nominal. A table compares baseline, scenario and
the two range cases at three dates.

### R7. One chart component

All pages draw with one function (`columnChart` in `src/base.js`): columns above and below one
baseline, a net tick, optional projection class, scenario band, lines on the same axis, target rule,
"Today" line, flag lane, status track, selective labels, slot-wide hit targets, keyboard stepping
and one tooltip. It is the spec for the ECharts wrapper the app needs. Never a second y-scale.

### R8. Decisions for the owner

1. **Five destinations** (R2.9) instead of seven. Recommended.
2. **Projection on by default** on the Overview, 24 months at 5Y. Recommended; the switch remembers.
3. **Own-company dividends excluded** from income and savings rate by default. Recommended.
4. **Projected classes in muted hues** (as drawn, with the contrast relief in R3) or one neutral
   column per projected month. Recommended: as drawn.
5. **Milestone labels** in the lane (as drawn) or flags only with labels on hover. Recommended: as
   drawn; the switch hides the lane.

### R9. Consequences for the plan (v3)

Design assumes, beyond plan v2: liabilities and the net tick in the month-end result; `gap` reasons
per month (unknown, incomplete) exposed to the UI; a `milestone` entity (dated, optional cash and
asset effect, planned or done, derived ones from the plan); movement flow type and a fixed category
for the cash-flow layer, with coverage per month (this brings the savings rate forward from §13);
monthly company statements with ledger drill-down (D-0008); projection runs pinned to close, flow
window and assumption version; a dated, sourced tax-parameter table for ISK estimates.

## 1. The idea in one paragraph

A control room is a room where a few people watch one large, calm picture and are told quickly when
something needs a hand. Watchfloor borrows that structure rather than the film-set decoration: one
dominant display (monthly net worth as columns), a ring of big figures that answer "how much, how
liquid, which way is it moving", and a status board that says whether the picture can be trusted and
what the operator must do (log in, import, reconcile). The mood comes from discipline: a dark quiet
surface, colour reserved for data and for status, and a time stamp on everything.

## 2. Principles

1. **Dark and quiet.** Real control rooms follow a "nothing lit unless it matters" rule. Chrome is
   monochrome. Colour appears in exactly two roles: the six asset classes, and status.
2. **Every control-room cue must carry information.** Status lamps, the clock, "as of" stamps and the
   month-status track are in because they answer a question. Scanlines, glows, HUD brackets, fake
   panel ids, radar sweeps and typewriter effects are out.
3. **One hero.** One number at display size (net worth), one dominant chart. Everything else is a
   supporting figure at a clearly lower size.
4. **Trust is part of the picture.** Stale or missing data is shown where the number is shown, not
   on a separate admin page only. The Overview always says how much of the value is fresh.
5. **A tool first.** Desktop is the main target, the phone gets the same content in one column, and
   every chart value is reachable without hovering (table view, keyboard).
6. **Public-safe by construction.** Privacy mode and a demo dataset are product features, so README
   screenshots never involve real balances.

## 3. Direction options

| | A. Grid operator (recommended) | B. Phosphor console | C. Daylight situation report |
|---|---|---|---|
| Look | Blue-black room, hairline panels, neutral ink, six validated data hues, reserved status colours | Monochrome green or amber on black, monospace everywhere, CRT texture | Light paper-grey surfaces, print-like tables, small charts |
| Reference | Power-grid and process control displays, modern trading terminals | Film and retro terminals | Printed mission reports, bank statements |
| Strength | Reads as an ops room at a glance and stays legible for daily use; six classes separable; photographs well | Strongest first impression | Best for long reading, printing and bright rooms |
| Weakness | Needs restraint to avoid generic "dark dashboard" | One hue cannot separate six asset classes; all-mono type hurts reading; tiring daily; kitsch | Loses the big-screen feel the owner asked for |
| Verdict | **Build this** | Rejected | Kept as the light theme of A, not as a separate design |

Direction A is what the mockup shows.

## 4. Visual language (direction A)

### Colour

Surfaces and ink (dark, default):

| Token | Hex | Use |
|---|---|---|
| `--plane` | `#070a0e` | page background, the "room" |
| `--panel` | `#0d1218` | panel and chart surface |
| `--raised` | `#151d27` | tooltip, pressed controls, hover band |
| `--line` / `--line-strong` | `#1b2530` / `#2a3644` | panel borders / control borders, meter tracks |
| `--grid` / `--axis` | `#19232e` / `#2f3c4b` | chart gridlines / baseline, solid hairlines only |
| `--ink` / `--ink-2` / `--ink-3` | `#e8eef4` / `#a3b1c2` / `#7b8a9c` | primary / secondary / muted text (16.1, 8.6, 5.3 : 1 on the panel) |

Asset classes. The order is fixed and is also the stack order, bottom to top. Colour follows the
class, never its rank, and a seventh class is never given a generated hue (it folds into an
existing class or "Other").

| # | Class | Dark | Light | Why this position |
|---|---|---|---|---|
| 1 | Cash & savings | `#199e70` | `#1baf7a` | most stable, at the baseline |
| 2 | Brokerage | `#3987e5` | `#2a78d6` | largest block |
| 3 | Private companies | `#c98500` | `#eda100` | steps with book closes and dividends |
| 4 | P2P lending | `#d55181` | `#e87ba4` | small |
| 5 | Physical assets | `#9085e9` | `#6250d6` | small, depreciating |
| 6 | Crypto | `#d95926` | `#eb6834` | most volatile, on top so its swings show in the silhouette |

The hues are six of the eight in the `dataviz` skill's reference palette. Green and red were left
out because they are the status colours. All 720 orderings of the six were run through the skill's
validator; 140 pass every gate in both modes and this one was chosen from the top tier because it
puts each class where the table above says. Validator output for the chosen order:

```
node scripts/validate_palette.js "#199e70,#3987e5,#c98500,#d55181,#9085e9,#d95926" --mode dark --surface "#0d1218"
  PASS lightness band · PASS chroma floor · PASS CVD separation (worst adjacent ΔE 13.2, target ≥ 8)
  PASS normal-vision floor (worst adjacent ΔE 19.3, floor 15) · PASS contrast (all ≥ 3:1)
node scripts/validate_palette.js "#1baf7a,#2a78d6,#eda100,#e87ba4,#6250d6,#eb6834" --mode light --surface "#fbfcfc"
  PASS lightness band · PASS chroma floor · PASS CVD separation (worst adjacent ΔE 16.3)
  PASS normal-vision floor (19.6) · WARN contrast: three fills below 3:1 on the light surface
```

The light-mode contrast warning is the documented relief case: it is allowed only because the chart
ships a legend, a table view and a full tooltip. That obligation is part of the spec.

Status (reserved, never used for a series, always icon plus word):

| State | Hex | Icon | Meaning for a data source |
|---|---|---|---|
| OK | `#0ca30c` | check in circle | within its freshness target |
| Stale | `#fab219` | clock | past its target, last known value is being shown |
| Action needed | `#ec835a` | diamond with mark | the owner must do something, e.g. log in with BankID |
| Error | `#d03b3b` | cross in circle | the connector failed for a reason the owner cannot fix by logging in |
| Manual | muted ink | pencil | value is typed in, review on a schedule |

Change indicators use `#3dbb55` up and `#f07b7b` down in dark (7.8 and 7.0 : 1), `#006300` and
`#b42a2a` in light, and always carry an arrow and a sign. Only the arrow is coloured; the figure
stays in ink.

### Typography

- **IBM Plex Sans** for everything including the hero figure; **IBM Plex Mono** only for the clock,
  small badges and axis ticks. Both are open-licensed and are bundled locally in the app. A wealth
  app should make no third-party requests; only the mockup uses a font CDN.
- The hero figure is the same sans as the rest, weight 500, 64 px on desktop. A display or monospace
  face on the big number is the fastest route to kitsch.
- Large standalone figures use proportional digits. Tabular digits only where numbers align in a
  column (tables, lists, tooltip rows).
- Panel labels are 11 px uppercase with letter-spacing. That one device does most of the
  "instrument panel" work.
- Amounts are grouped with spaces and suffixed `kr` (`5 474 000 kr`); axis ticks are compact
  (`2M`, `4M`). Number format follows a locale setting, not the UI language.

### Density, grid, shape

- Three columns on the main floor: figures (15 rem), hero (flexible), status board (19.5 rem), with
  12 px gaps. Panels are flat with a 1 px border and a 6 px radius. No shadows except the tooltip.
- All sizes are in rem, so wall mode scales the whole layout from one root value.
- Dense but not cramped: 13 px body text, 12 px secondary, 11 px labels. Lists have 9 rows at most
  before they link to their page.

### Motion

- On load and on range change the columns rise once (about half a second, staggered left to right).
- The live dot beside the clock pulses slowly. Nothing else moves on the desk view.
- The reference strip scrolls only in wall mode.
- `prefers-reduced-motion` turns all of it off.

## 5. The hero chart

- **Form:** 60 monthly columns (5 years), stacked by asset class by default, with a toggle to plain
  total columns. Columns, not a line or area: month-ends are discrete observations, columns are what
  the owner asked for, and a stack shows both the level and where a dip came from (in the demo data
  the 2022 drawdown is visibly the crypto block shrinking).
- **Ranges:** 1Y, 3Y, 5Y in the filter row above everything it scopes. At 1Y the axis shows month
  names; at 3Y and 5Y only years.
- **Marks:** columns at most 24 px wide, 4 px rounded top, square at the baseline, 2 px surface gap
  between segments, no outlines. Gridlines are solid hairlines.
- **Labels:** exactly two direct labels, the open month and the low point. Everything else is read
  from the axis, tooltip or table.
- **Legend:** always present (six swatches above the plot). The Allocation panel repeats the same
  swatches beside each class's figures.
- **Hover and keyboard:** the hit target is the whole month slot. The hovered column stays lit, the
  others dim, and one tooltip lists the total, the change on the previous month, all six classes
  with amount and share, and net contributions. The same works with `←` `→` when the plot has focus.
- **Table view:** a toggle swaps the plot for a month-by-class table. This is the accessible twin of
  the chart and what makes the light-mode contrast relief legitimate.
- **Month-status track:** a thin mark under each column says whether the month is *backfilled from an
  import*, *closed* (reconciled and signed off) or *open* (month to date). With five years of history
  partly rebuilt from old records, this tells the reader how much to trust each column. Revision 2
  adds *unknown*, *incomplete* and *revised* (R4).
- **Total mode:** closed months in de-emphasis grey, the open month in full ink (emphasis form).
- **Liabilities:** stack below the zero line in neutral grey, with net worth marked by a tick on each
  column. One axis only; never a second y-scale. Drawn in revision 2 (R4).
- **Projection:** future months in a lighter step of the same hues with the scenario band behind
  them. Drawn in revision 2 (R3), on the Overview and on Planning.
- **Milestones:** flags in a lane above the plot (R5).
- **Later variants on the same component:** liquid vs illiquid stack, per-currency stack.

## 6. Information architecture

**Revision 2:** five destinations in the top bar and the same five in the phone tab bar: Overview,
Accounts, Cash flow, Planning, Data (R2.9). The pages below still exist; Assets and Companies are
reached through Accounts, Connectors and Close through Data, and **Cash flow** is new (R6).

Revision 1 had: top bar on desktop (seven destinations plus settings), bottom tab bar on the phone
(Overview, Accounts, Planning, Health, More).

| Page | Purpose | Main content |
|---|---|---|
| **Overview** (main floor) | The big picture and whether it can be trusted | See section 7 |
| **Cash flow** (revision 2) | How much comes in, goes out and is saved | Income against spending by month, savings rate, seven categories, where the saving landed, the averages that feed the plan |
| **Accounts** | Every account grouped by institution and class | Table: balance in native and base currency, share, change, freshness; filter by class, currency, institution |
| **Account detail** | One account over time | Balance history columns, holdings (for brokers and wallets), transactions or statements, source and last sync, manual adjustment log |
| **Assets** (physical register) | Things owned: mining hardware, gear bought to resell | Register with purchase date and cost, valuation method (straight-line, manual, market), current value, sold items with realised result; total by category |
| **Companies** | Wholly-owned companies valued from their balance sheets | Per company: equity over time, last closed period, cash, dividends paid to the owner, valuation basis (book equity by default) |
| **Connectors** (data health) | State of every data source | Status board in full: last success, next run, freshness target, error log, "log in" and "import" actions, coverage of value |
| **Close** (imports and monthly close) | Turn a month from open to closed | Checklist per month: every account reconciled or imported, FX fixed, manual valuations reviewed, differences explained, sign-off; import history |
| **Planning** | Projections, FIRE, scenarios (later phase) | Same column component extended into the future, assumptions panel, scenario compare, FI date |
| **Settings** | Base currency, locale, theme, privacy defaults, freshness targets, backups | Forms |

Navigation rules: every figure on the Overview links to the page that explains it (a class to
Accounts filtered by that class, a source row to its connector, the close strip to Close). Account
detail is reached from Accounts, Movers and tooltips, not from the top bar.

## 7. The main floor: what is on it and why

**Revision 2 layout:** hero (figure, chart) on the left with the figures strip under it; a rail on
the right with "Needs attention" above "Allocation"; a closed drawer for movers, milestones and
reference rates. The reasons in the table still hold; the positions changed as follows. Liquid, this
month, cash runway and independence are four of the five figures in the strip, joined by **saved per
month** (12-month average and savings rate, links to Cash flow). The data health board and the
action queue are one panel. Movers and the reference strip are in the drawer. The filter row is gone
(R1, R2).

Revision 1 table:

| Element | Position | Why it is there |
|---|---|---|
| **Net worth hero figure** with change vs last close, 12 months and since start | centre, top | The one number. Three comparisons give direction at three time scales. |
| **Monthly column chart** | centre, about 60 % of the width | The owner's central request and the dominant display. |
| **Liquid / illiquid** | left | "How much could I use?" A share against the whole, shown as a figure and meter. |
| **This month: contributions vs market** | left | Separates money added from money earned or lost, the first question after "it went up". |
| **Cash runway** | left | Everyday safety figure: cash divided by planned monthly spend, with a 12-month trend. |
| **Financial independence progress** | left | The hook into Planning: share of target and the year it lands at the current pace. |
| **Data health board** | right | One line per source with status, age and the action it needs; headline is the share of value within its freshness target. This is where "log in with BankID" surfaces. |
| **Allocation** | below, left | The current split with amounts, shares and change. A thin segmented bar plus a list, not a donut. |
| **Movers** | below, centre | Which accounts moved the month, largest first. |
| **Monthly close and action queue** | below, right | What the owner has to do, with one button each. |
| **Reference strip** | bottom edge | FX rates and index levels the valuation depends on. Static on the desk, scrolling on the wall. |
| **Top bar** | top | Navigation, a "needs attention" count on Connectors, demo-data badge, date and time of last sync, privacy / theme / wall toggles. |

Freshness is per source, not global: a bank is stale after a day, company books after a month-end
plus a grace period, a manual valuation after its review interval. Stale sources keep contributing
their last known value and the affected figures say so.

## 8. Wall mode (TV / kiosk)

A mode of the Overview (`W`, a top-bar button, or `/?wall` in the app), meant for a TV or a spare
monitor.

- The root font size becomes `100vw / 90`, so the layout is identical at 1080p and 4K and readable
  from across a room (the hero figure is about 112 px tall at 1080p).
- Removed: navigation, chart controls, the drawer, action buttons. Nothing on the wall is clickable.
- Kept: hero figure and changes, the chart with its projection and milestones, the figures strip,
  the attention panel with status words in place of buttons, allocation, the reference strip
  (scrolling, wall only in revision 2), and a large clock.
- Reloads data on a timer. A source needing a login shows on the board in the action colour; the
  wall never shows a login form.
- Options in Settings: start in privacy mode, rotate the range (5Y, 3Y, 1Y) every minute, dim at
  night, shift the layout by a few pixels each hour to protect OLED panels.
- Wall mode follows the chosen theme and defaults to dark.

## 9. Privacy mode

For screenshots, demos, screen sharing and a TV that guests can see.

- Toggle with `P` or the eye button; state is remembered per device; a setting can make it the
  default for wall mode.
- Every absolute amount is replaced with a fixed-width mask (`••• •••`), the same width whatever the
  magnitude, so digit count does not leak.
- Shares, percentage changes, months of runway and progress to target stay visible: the screen still
  tells the story.
- The chart keeps its shape and the y-axis switches to an index where the latest month is 100.
  Tooltips show the index and shares.
- Masking is done by not rendering the value, never by a CSS blur over real digits: blurred text can
  be recovered from a screenshot and stays in the page source.
- In the app the server omits amounts from the response when privacy is on, so they are not in the
  DOM or the network log either.
- Separate from privacy mode, a **demo dataset** (`--demo`, the same generator as the mockup)
  produces the README screenshots. Privacy mode hides real numbers; the demo dataset has none.

## 10. Light mode

Dark is the default and the identity. Light is supported as a "daylight" theme, not an afterthought:

- Setting with three values: Dark, Light, Auto (follow the OS). Default: Dark.
- Same tokens and layout. Surfaces become paper-grey (`#e9ecef` page, `#fbfcfc` panels) and ink flips.
- The six class colours are separately chosen light steps of the same hues (table in section 4),
  validated against the light surface, not an automatic inversion.
- Status hues are unchanged. On a light surface the amber and orange are low-contrast by nature, so
  the icon and word carry the meaning. Never colour alone.
- Reasons to keep it: bright rooms, printing and PDF export of a month-end report, and readers who
  find dark interfaces tiring.

## 11. Phone and tablet

- Below 1240 px: the hero spans the full width, the figures strip follows, attention and allocation
  sit side by side.
- Below 760 px: one column in this order: hero figure, chart, figures (two per row), attention,
  allocation, drawer. Navigation moves to a bottom tab bar with an attention dot on Data. Sub-pages
  stack the same way; wide statements scroll sideways under a fixed first column.
- The chart still works at 390 px (84 columns with the projection, 3 px each) as a shape; tap a
  column for the tooltip, use the table view for exact values. Narrow charts drop the end labels
  and thin the axis labels instead of letting them touch.

## 12. Accessibility

- Text contrast: primary, secondary and muted ink all pass 4.5 : 1 on the panel in both themes.
- Colour is never the only channel: classes have a legend and labelled rows, status has icon and
  word, changes have arrow and sign.
- The chart is keyboard-operable and has a table twin. Tooltips add detail but gate nothing.
- Colour-vision checks are computed, not eyeballed (section 4). A texture fill for the six classes is
  reserved for a high-contrast setting, print and `forced-colors`; it is off by default.

## 13. How the mockup was checked

Rendered in a headless browser and inspected at 1440×900 (default, hover tooltip, privacy, light,
1Y total, table view), 1920×1080 wall mode in both themes, 1024 px tablet and a 390×844 phone
viewport. Fixed during that pass: number grouping that was too tight, a tooltip highlight that was
lost after a re-render, stretched panels on tablet and phone, and wrapped labels on the phone.
Not checked: real touch interaction on a device, Safari and Firefox, a physical TV.

**Revision 2** was rendered with `design/render.mjs` (headless Chrome) and inspected: Overview at
1440×900 in default, hovered projected month, 1Y with the incomplete month pinned, 3Y total columns,
table view, projection and flags off, drawer and sources open, privacy, light; wall mode at
1920×1080 in both themes; tablet 1024 px; phone 390 px. Account, Company, Cash flow and Planning at
1440 px full page and 390 px, plus light, privacy, "since founding", dividends counted with 36
months, and nominal. All five pages were also checked by script for horizontal overflow at 390,
1024 and 1440 px and for script errors while toggling table, privacy and theme: none. Fixed during
the pass: icons inside tooltips stretched over the plot, truncated figure captions, colliding flag
labels (now measured and laid out in two rows), a "Today" label that sat under a flag on the phone,
overlapping year labels on the phone, a range so wide it flattened the planning chart, and two
phone and tablet overflows. Still not checked: a real device, Safari and Firefox, a physical TV.

## 14. Open questions for the owner

Questions 1 and 2 were answered in D-0005 and D-0008 (six classes for now; book equity). The open
ones for revision 2 are in R8.

1. **Six asset classes as drawn?** Alternative: split Brokerage into funds and stocks, which needs a
   seventh hue and makes small segments harder to read. Recommendation: keep six; split on the
   Accounts page.
2. **Company valuation on the Overview:** book equity (as drawn) or a multiple? Recommendation: book
   equity as the default, with an optional per-company override shown as a separate figure.
3. **Does the open month belong in the chart?** As drawn it is shown and marked "open".
   Recommendation: keep it, because the live column is what makes the screen feel alive.
4. **Product name and logo.** The mockup uses the codename and a three-column mark as placeholders.
