# Watchfloor · Revision 3
2026-11-27 · Synthetic demo persona from `design/src/base.js`.

## Merge
- A contributes the emphasis on one dominant number and short labels.
- B supplies the compact segmented top bar, opaque bento tiles, metric rail and status lamps.
- C supplies the six-class chart, muted forecast and scenario range, milestone markers, thin allocation bar and rounded-square dot grid. Milestones use flags.
- Desk Overview opens at 5Y, phone at 1Y. Company keeps the equity bridge, P&L and expandable monthly statements.
- `overview.html?wall` is display-only. W returns to desk. The clock runs in Stockholm time and Last updated marks the synthetic snapshot.

## Tokens and contrast
- Plane `#080808`, tiles `#111111`, tooltip `#191919`, selected `#292929`, dividers `#303030`, grid `#323232`.
- Ink `#f3f3f3 / #b5b5b5 / #a1a1a1`. Ratios on tiles are 17.02 / 9.21 / 7.31. Quiet ink is 5.63 on selected and 7.00 on the forecast field.
- Segoe UI Variable for display, Cascadia Mono for time and values. Desk gutters 12 px, tile radius 13 px.
- Dots are 2.1 px rounded squares on a 12 px pitch at 13% peak opacity, radially faded. Opaque chrome and tiles confine them to the gutters.
- Cash `#199e70`, Brokerage `#3987e5`, Companies `#c98500`, P2P `#d55181`, Physical `#9085e9`, Crypto `#d95926`. Series hues are for marks.
- Columns cap at 24 px. Tops have a 4 px radius, limited by the mark size. Segments have 2 px gaps and gridlines are 1 px.
- The stack offsets debt from cash, then brokerage when needed, so it tops out at net worth. Allocation and month detail show gross classes.

## Spending tags
- The selector switches one tag on at a time and preserves it in the URL. Selecting a tag widens the range if its start is outside the current view.
- The first purchase gets a flag. From that month onward each hatched cap spans net worth to net worth plus cumulative tagged SEK, including scheduled costs from their forecast month.
- Motorcycle records 23,800 licence in May 2026, 12,400 gear in June, 5,900 gear in September, and 110,000 planned bike in May 2027. Total 152,100 SEK.
- Holiday 2025 records 8,400 flights in April, 14,700 lodging in July and 9,800 local spending in August. Total 32,900 SEK.
- Hover or tap the flag, or step to its month with the arrow keys, for the purchase, cumulative spend, add-back value and full tag total.
- The add-back shows nominal cash paid. The forecast retains the bike's separate physical valuation and baseline scenario assumptions.

## Verification
- `node design/rev3/render.mjs` renders the five screenshots and checks contrast ≥4.5:1, layout, tag geometry and steps, input, wall mode and statement drill-downs.
- Set `PLAYWRIGHT_PATH` and `CHROME_PATH` as in `design/render.mjs` if needed. The captures use a fixed clock for reproducibility.
