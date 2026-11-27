# Watchfloor · Revision 4

2026-11-27 · D-0020 · Synthetic demo data from `design/src/base.js`.

## Changes from revision 3

- Overview is the always-on screen. Wall mode, its shortcut and its monitor control were removed.
- The top bar and source status sit directly on the page. Active navigation is underlined, and source lamps and the snapshot time read inline.
- Overview has two surfaces. Net worth, History and Allocation share the large tile. Four KPIs share a rail with thin dividers that reflow on smaller screens.
- Company uses the same navigation and surfaces, with its title and close status set directly on the page. Chart and statement controls use underlined selections.
- Spending tag caps, milestones, scenario range, allocation and company statement drill-downs retain their revision 3 behavior.

## Dot field and contrast

- Variant C’s 2.1 px rounded white squares repeat every 12 px. Opacity peaks at 25% over `#080808` and falls toward the edges in a broad ellipse.
- Tiles use `rgb(20 20 20 / 72%)`. Dots stay clear in the margins and gutters and show faintly through the tiles.
- A feathered mask softens dots under figures and nearby text. Chart labels use a thin dark stroke, and the statements table dims the field further.
- Text must reach 4.5:1 against a peak-opacity dot directly behind it. The render check composites that dot with the local surfaces and also checks chart overlays.

## Verification

- `node design/rev4/render.mjs` renders the five captures in headless Chrome and checks layout, contrast and interactions. Set `PLAYWRIGHT_PATH` and `CHROME_PATH` as needed.
- Overview fits 1440×900 and 1920×1080 with no scroll. Minimum checked text contrast was 5.93:1. A 3× crop confirmed dots stay faint beneath the net worth figure.
