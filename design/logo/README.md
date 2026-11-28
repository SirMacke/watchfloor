# Logo and favicon

2026-11-27 · three options for the owner to pick from · review sheet: `logo-options.png`

| | Mark | Idea |
|---|---|---|
| 1 | `1-bars/` | The existing three-bar chart mark, redrawn on the pixel grid. |
| 2 | `2-dots/` | The background's rounded squares as a 3×3 board; the lit ones climb like the chart. |
| 3 | `3-wall/` | A watch floor: a lit display wall with rows of stations fading into the room. |

Option 2 is wired into the app (`apps/web/public`, `nuxt.config.ts`, `TopBar.vue`) until the owner decides.

## Rules

- 16-unit grid, whole-number coordinates: crisp at 16 px and 32 px.
- The icon is a `#080808` tile (corner radius 4 of 16) with `#f3f3f3` shapes, so it reads on light and dark tab strips. The top bar uses the bare mark in the text colour, without the tile.
- Dots are 2 units with a 2-unit gap and `rx .5`, the proportions of the background field.

## Files per option

`icon.svg` (favicon), `mark.svg` (bare, `currentColor`), `lockup.svg` (mark and wordmark as live text),
`favicon.ico` (16/32/48), `icon-32.png`, `icon-180.png` (square, for apple-touch-icon), `icon-192.png`,
`icon-512.png`, `icon-maskable-512.png`.

## Rebuild or switch

    node design/logo/build.mjs            # regenerate everything from the shapes in build.mjs
    node design/logo/build.mjs --wire 1   # also copy option 1 into apps/web/public

Switching also means pasting that option's `mark.svg` into `apps/web/app/components/TopBar.vue`.
