# Watchfloor · Revision 5

2026-11-27 · D-0021 · All figures use synthetic fixture data.

## Layout
- Overview puts net worth above a full-width History chart, with the scenario band, milestone flags and spending-tag caps.
- Allocation remains a thin segmented bar. The four KPIs share one rail with dividers below the chart. The rail becomes two by two at 640px.
- Overview fits 1440×900 and 1920×1080 in one screen. On narrower layouts the chart and rail follow normal page flow.
- The unboxed nav links Overview, Accounts, Cash flow, Planning and Data. Company details use Accounts / Companies / Demo Konsult AB. Reserve `id="companies"` on the Accounts list for the breadcrumb.

## Dot field and surfaces
- Fixed grid of 2.1px rounded white squares, spaced 12px apart over `#080808`. Three unequal elliptical masks sit left of center, upper right and lower middle, with uninterrupted dark gaps.
- Mask alpha falls to zero at the edges. Dot opacity never exceeds 18%, including where masks overlap. Tiles let a little of the field through.
- `floor.js` shifts the masks every 500ms along sine waves with a 240s loop. Offsets stay within 32px horizontally and 26px vertically, with at most 0.63px of movement per update. Hidden tabs pause and resume in place. Reduced motion uses the starting positions.
- Set copy directly over the plane or a tile. Where copy needs stronger separation, use a rounded surface with a deliberate fill, as in `.statement-scroll` and `.tooltip`. Budget at least 4.5:1 contrast against a peak-opacity dot.

## Reuse
- Link `floor.css` and defer `floor.js` before the page script. The shared `Floor` module works on local HTML and independently of the optional synthetic fixture in `../src/base.js`.
- Use `<header class="topbar" id="topbar"></header>` and `.frame`. Set `body[data-page]` to the file stem. Add `data-nav="accounts"` for asset details. Add `data-snapshot` to a `<time datetime="…">` for Stockholm formatting.
- Reuse `.tile`, `.label`, `.number` / `.unit`, `.metrics` / `.metric`, `.segments`, `.detail-head` / `.breadcrumb`, `.chart-pair` / `.chart-tile`, `.plot`, `.series-key` and `.statement-scroll` / `.statement-table`.
- Use `Floor.palette` for asset colors, `fmt` / `money` / `signed` / `percent` for figures, and `plotFrame` / `svgMark` / `plotLabel` / `hairline` / `topBar` for SVG charts.
- Pair a focusable plot with a hidden `.tooltip[role="status"]`. `Floor.chartTooltip(host, { onDismiss, onNavigate })` provides `reset(title, status, value)`, `show(x, clientY)` and `hide()`. Add detail rows with `Floor.tipRows`.

## Verification
- Run `node design/rev5/render.mjs` with `playwright-core` available. Set `PLAYWRIGHT_PATH` to its npm install root and `CHROME_PATH` to Chrome as needed.
- The five page captures use reduced motion. The two field-only captures use the same fixed grid at 0s and 30s of Playwright's clock.
