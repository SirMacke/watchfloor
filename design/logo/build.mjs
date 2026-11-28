// Builds the logo options: SVG sources, PNG/ICO rasters and the review composite.
//
//   node design/logo/build.mjs            write every option and logo-options.png
//   node design/logo/build.mjs --wire 2   also copy option 2 into apps/web/public
//
// Marks are drawn on a 16-unit grid with whole-number coordinates, so a favicon
// lands on whole pixels at 16 px and 32 px. Needs the Playwright that apps/web
// already depends on (bundled Chromium, or the system Chrome as a fallback).
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, '../../apps/web')
const { chromium } = createRequire(join(web, 'package.json'))('@playwright/test')

const INK = '#f3f3f3'    // --ink
const PLANE = '#080808'  // --plane
const FONT = `'Segoe UI Variable','Segoe UI',Arial,sans-serif`

const square = (x, y, opacity) => `<rect x="${x}" y="${y}" width="2" height="2" rx=".5"${opacity ? ` opacity="${opacity}"` : ''}/>`
const DIM = '.22'

/** `glyph` sits in a 16×16 tile; `box` is the square viewBox of the bare mark. */
export const options = [
  {
    n: 1, slug: 'bars', name: 'Bars', note: 'current mark', box: '2 2.5 11 11',
    glyph: [
      '<rect x="2" y="9" width="3" height="4" rx=".8"/>',
      '<rect x="6" y="6" width="3" height="7" rx=".8"/>',
      '<rect x="10" y="3" width="3" height="10" rx=".8"/>',
    ],
  },
  {
    n: 2, slug: 'dots', name: 'Dots', box: '3 3 10 10',
    // The background's rounded squares as a 3×3 board; the lit ones climb like the chart.
    glyph: [0, 1, 2].flatMap(row => [0, 1, 2].map(column =>
      square(3 + 4 * column, 3 + 4 * row, row + column >= 2 ? '' : DIM))),
  },
  {
    n: 3, slug: 'wall', name: 'Wall', box: '3 3 10 10',
    // A watch floor: one lit display wall, rows of stations fading into the room behind it.
    // Same pitch as the dot grid, with the top row fused into the wall.
    glyph: [
      '<rect x="3" y="3" width="10" height="2" rx=".5"/>',
      ...[0, 1, 2].map(column => square(3 + 4 * column, 7, '.7')),
      ...[0, 1, 2].map(column => square(3 + 4 * column, 11, '.35')),
    ],
  },
]

const lines = (parts, indent = '  ') => parts.map(part => indent + part).join('\n')

/** Favicon and app icon. `bleed` drops the rounded corners; `scale` shrinks the glyph for mask safe zones. */
export function iconSvg(option, { bleed = false, scale = 1 } = {}) {
  const transform = scale === 1 ? '' : ` transform="translate(8 8) scale(${scale}) translate(-8 -8)"`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <rect width="16" height="16"${bleed ? '' : ' rx="4"'} fill="${PLANE}"/>
  <g fill="${INK}"${transform}>
${lines(option.glyph, '    ')}
  </g>
</svg>
`
}

/** Bare mark, as used inline in the top bar. Takes the text colour. */
export const markSvg = option => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${option.box}" fill="currentColor">
${lines(option.glyph)}
</svg>
`

/** Top-bar lockup: 20 px mark, 9 px gap, the wordmark as live text (same stack as the app). */
export const lockupSvg = (option, textWidth) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${29 + Math.ceil(textWidth)} 24" fill="${INK}">
  <svg x="0" y="2" width="20" height="20" viewBox="${option.box}">
${lines(option.glyph, '    ')}
  </svg>
  <text x="29" y="18.4" font-family="${FONT}" font-size="18" font-weight="700" letter-spacing="-.81">Watchfloor</text>
</svg>
`

function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, index) => {
    const at = 6 + 16 * index
    header.writeUInt8(size % 256, at)
    header.writeUInt8(size % 256, at + 1)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(({ png }) => png)])
}

const dataUri = svg => 'data:image/svg+xml,' + encodeURIComponent(svg)

function composite() {
  const tab = (option, title, active) => `<span class="tab${active ? ' on' : ''}">
    <img src="${dataUri(iconSvg(option))}" width="16" height="16" alt=""><b>${title}</b>${active ? '<i>✕</i>' : ''}</span>`
  const strip = (option, theme) => `<div class="strip ${theme}">${tab(option, 'Watchfloor', true)}${tab(option, 'Watchfloor · Accounts', false)}</div>`
  const cell = (row, option) => ({
    head: `<div class="head"><b>${option.n}</b><span>${option.name}${option.note ? ` · ${option.note}` : ''}</span></div>`,
    light: strip(option, 'light'),
    dark: strip(option, 'dark'),
    sizes: `<div class="sizes"><img src="${dataUri(iconSvg(option))}" width="128" height="128" alt=""><img src="${dataUri(iconSvg(option))}" width="32" height="32" alt=""></div>`,
    bar: `<div class="bar"><span class="brand">${markSvg(option)}Watchfloor</span></div>`,
  })[row]
  const rows = [['head', ''], ['light', 'Tab 16'], ['dark', ''], ['sizes', '128 · 32'], ['bar', 'Top bar']]
  return `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; width: 844px; background: #131313; color: ${INK}; font: 12px/1.3 ${FONT}; }
  main { display: grid; grid-template-columns: 48px repeat(3, 236px); gap: 14px 16px; padding: 18px 20px 22px; align-items: center; }
  .label { color: #8d8d8d; font-size: 11px; }
  .head { display: flex; align-items: baseline; gap: 10px; }
  .head b { font-size: 34px; font-weight: 700; letter-spacing: -.04em; line-height: 1; }
  .head span { color: #b5b5b5; font-size: 14px; }
  .strip { display: flex; align-items: flex-end; height: 42px; padding: 0 6px; border-radius: 9px 9px 0 0; overflow: hidden; }
  .strip.light { background: #dee1e6; color: #474747; }
  .strip.dark { background: #202124; color: #9aa0a6; }
  .tab { display: flex; align-items: center; gap: 8px; height: 34px; width: 112px; padding: 0 9px; border-radius: 9px 9px 0 0; white-space: nowrap; overflow: hidden; }
  .tab b { flex: 1; min-width: 0; overflow: hidden; font-weight: 400; mask-image: linear-gradient(90deg, #000 70%, transparent); }
  .tab i { font-style: normal; font-size: 9px; opacity: .7; }
  .tab img { flex: none; }
  .light .tab.on { background: #fff; color: #1f1f1f; }
  .dark .tab.on { background: #35363a; color: #e8eaed; }
  .sizes { display: flex; align-items: flex-end; gap: 22px; height: 168px; padding: 20px; border-radius: 9px; background: #262626; }
  .bar { position: relative; display: flex; align-items: center; height: 58px; padding: 0 20px; border-radius: 9px; background: ${PLANE}; overflow: hidden; }
  .bar::before { content: ""; position: absolute; inset: 0; opacity: .18;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12'%3E%3Crect x='5' y='5' width='2.1' height='2.1' rx='.55' fill='%23fff'/%3E%3C/svg%3E");
    mask-image: radial-gradient(ellipse 60% 140% at 100% 0, #000 8%, #000b 39%, #0004 68%, transparent 100%); }
  .brand { position: relative; display: inline-flex; align-items: center; gap: 9px; font-size: 18px; font-weight: 700; letter-spacing: -.045em; }
  .brand svg { width: 20px; height: 20px; }
  </style><main>${rows.map(([row, label]) =>
    `<span class="label">${label}</span>` + options.map(option => cell(row, option)).join('')).join('')}</main>`
}

async function main() {
  const wire = process.argv.includes('--wire') ? Number(process.argv[process.argv.indexOf('--wire') + 1]) : null
  if (wire !== null && !options.some(option => option.n === wire)) throw new Error('--wire takes 1, 2 or 3')

  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  async function png(svg, size) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `)}`)
    return page.screenshot({ omitBackground: true })
  }
  await page.setContent(`<span style="font:700 18px ${FONT};letter-spacing:-.045em">Watchfloor</span>`)
  const textWidth = await page.locator('span').evaluate(node => node.getBoundingClientRect().width)

  for (const option of options) {
    const dir = join(here, `${option.n}-${option.slug}`)
    await mkdir(dir, { recursive: true })
    const icon = iconSvg(option)
    const files = {
      'icon.svg': icon,
      'mark.svg': markSvg(option),
      'lockup.svg': lockupSvg(option, textWidth),
      'icon-32.png': await png(icon, 32),
      'icon-180.png': await png(iconSvg(option, { bleed: true }), 180),   // apple-touch-icon: iOS rounds it
      'icon-192.png': await png(icon, 192),
      'icon-512.png': await png(icon, 512),
      'icon-maskable-512.png': await png(iconSvg(option, { bleed: true, scale: .8 }), 512),
      'favicon.ico': ico(await Promise.all([16, 32, 48].map(async size => ({ size, png: await png(icon, size) })))),
    }
    for (const [name, body] of Object.entries(files)) await writeFile(join(dir, name), body)

    if (option.n === wire) {
      const out = join(web, 'public')
      await mkdir(out, { recursive: true })
      for (const [from, to] of [
        ['icon.svg', 'favicon.svg'], ['favicon.ico', 'favicon.ico'], ['icon-180.png', 'apple-touch-icon.png'],
        ['icon-192.png', 'icon-192.png'], ['icon-512.png', 'icon-512.png'], ['icon-maskable-512.png', 'icon-maskable-512.png'],
      ]) await copyFile(join(dir, from), join(out, to))
      console.log(`wired option ${option.n} into apps/web/public; paste ${option.n}-${option.slug}/mark.svg into TopBar.vue`)
    }
  }

  const sheet = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 844, height: 600 } })
  await sheet.setContent(composite())
  await sheet.locator('main').screenshot({ path: join(here, 'logo-options.png') })
  await browser.close()
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
