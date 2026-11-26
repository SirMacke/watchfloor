# Watchfloor design concept

Date: 2026-11-26. Status: proposal for owner review, input to `00-PLAN.md`.
All data in the mockups is synthetic and generated from a fixed seed.

## Files

| File | What it is |
|---|---|
| `design/mockup-overview.html` | Self-contained static mockup of the Overview screen in the recommended direction. Open it in a browser. |
| `design/mockup-wall.html` | Forwards to `mockup-overview.html#wall`. Wall mode is a mode of the Overview, not a second page. |
| `design/screenshots/*.png` | Renders of the mockup: `overview`, `overview-hover`, `overview-light`, `overview-privacy`, `wall` (1920×1080), `phone` (390×844). |

Mockup URL flags (combine with commas): `#wall`, `#privacy`, `#light`, `#range=12|36|60`, `#total`,
`#table`, `#focus=2022-06`. Keys: `P` privacy, `W` wall, `T` theme, `←` `→` step through months when
the chart has focus.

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
  partly rebuilt from old records, this tells the reader how much to trust each column.
- **Total mode:** closed months in de-emphasis grey, the open month in full ink (emphasis form).
- **Liabilities (not in the demo data):** stack below the zero line in neutral grey, with net worth
  marked by a tick on each column. One axis only; never a second y-scale.
- **Later variants on the same component:** liquid vs illiquid stack, per-currency stack, and a
  projection range for Planning where future months are drawn in a lighter step of the same hues
  with the scenario band behind them.

## 6. Information architecture

Top bar on desktop (seven destinations plus settings), bottom tab bar on the phone (Overview,
Accounts, Planning, Health, More).

| Page | Purpose | Main content |
|---|---|---|
| **Overview** (main floor) | The big picture and whether it can be trusted | See section 7 |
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
- Removed: navigation, filters, movers, action buttons, hints. Nothing on the wall is clickable.
- Kept: hero figure and changes, the chart, the four figures, the status board with status words in
  place of buttons, allocation as one tall segmented bar with shares printed on it, the reference
  strip (scrolling), and a large clock.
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

- Below 1240 px: the hero spans the full width, figures sit in a 2×2 block beside the status board,
  the lower panels reflow to two columns.
- Below 760 px: one column in this order: hero figure, chart, figures (2×2), data health,
  allocation, movers, action queue. Navigation moves to a bottom tab bar with an attention dot on
  Health. The filter row scrolls sideways.
- The 60-column chart still works at 390 px (4 px columns) as a shape; tap a column for the tooltip,
  use the table view for exact values.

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

## 14. Open questions for the owner

1. **Six asset classes as drawn?** Alternative: split Brokerage into funds and stocks, which needs a
   seventh hue and makes small segments harder to read. Recommendation: keep six; split on the
   Accounts page.
2. **Company valuation on the Overview:** book equity (as drawn) or a multiple? Recommendation: book
   equity as the default, with an optional per-company override shown as a separate figure.
3. **Does the open month belong in the chart?** As drawn it is shown and marked "open".
   Recommendation: keep it, because the live column is what makes the screen feel alive.
4. **Product name and logo.** The mockup uses the codename and a three-column mark as placeholders.
