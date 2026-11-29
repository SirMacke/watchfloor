// Checks the background dot field: that it moves when it should, that the dot grid itself stays put, that
// "still" and reduced motion stop it, and what it costs the page's main thread.
// Usage: start the app (demo seed), then  BASE_URL=http://127.0.0.1:3000 node test/backdrop-check.mjs
// OUT (a folder) also saves frames a few seconds apart, with the page content hidden so only the field shows.
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT
const gap = Number(process.env.GAP_MS ?? 20000)
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []
const check = (name, ok, note) => { console.log(ok ? 'ok  ' : 'FAIL', name, note ?? ''); if (!ok) failures.push(name) }

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...options })
  const page = await context.newPage()
  await page.goto(base + '/accounts', { waitUntil: 'networkidle' })
  return { context, page }
}
/** Brightness of the field on a coarse grid, and where the lit dots are (pixel offsets within the 12 px tile). */
const sample = page => page.evaluate(async () => {
  const field = document.querySelector('.dot-field')
  const clouds = [...field.querySelectorAll('.dot-cloud')].map((cloud) => {
    const style = getComputedStyle(cloud), inner = getComputedStyle(cloud.querySelector('i'))
    return { cloud: new DOMMatrix(style.transform), inner: new DOMMatrix(inner.transform), opacity: Number(style.opacity), running: style.animationName !== 'none' }
  })
  return clouds.map(c => ({ x: c.cloud.e, y: c.cloud.f, netX: c.cloud.e + c.inner.e, netY: c.cloud.f + c.inner.f, opacity: c.opacity, running: c.running }))
})
const cpu = async (page, ms) => {
  const client = await page.context().newCDPSession(page)
  await client.send('Performance.enable')
  const read = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  const before = await read()
  await page.waitForTimeout(ms)
  const after = await read()
  const delta = key => Math.round((after[key] - before[key]) * 1000)
  return { task: delta('TaskDuration'), script: delta('ScriptDuration'), style: delta('RecalcStyleDuration'), layout: delta('LayoutDuration') }
}

// 1. Moving by default: the clouds travel and fade, the dots stay exactly where they are.
{
  const { context, page } = await open()
  await page.addStyleTag({ content: '.topbar, main { visibility: hidden !important }' })
  await page.waitForTimeout(1500)
  const first = await sample(page)
  if (out) await page.screenshot({ path: `${out}/backdrop-0s.png` })
  await page.waitForTimeout(gap)
  const second = await sample(page)
  if (out) await page.screenshot({ path: `${out}/backdrop-${Math.round(gap / 1000)}s.png` })
  const moved = first.map((cloud, index) => Math.round(Math.hypot(second[index].x - cloud.x, second[index].y - cloud.y)))
  check('clouds drift', moved.every(distance => distance >= 5), `${moved.join(', ')} px in ${gap / 1000} s`)
  check('clouds fade', first.some((cloud, index) => Math.abs(second[index].opacity - cloud.opacity) > .02), second.map(c => c.opacity.toFixed(2)).join(', '))
  check('dot grid stays put', [...first, ...second].every(cloud => Math.abs(cloud.netX) < .01 && Math.abs(cloud.netY) < .01))
  const cost = await cpu(page, 10000)
  check('main thread stays idle while it moves', cost.task < 400, `${cost.task} ms of tasks in 10 s (script ${cost.script}, style ${cost.style}, layout ${cost.layout})`)

  // 2. The switch in the top bar stops it and is remembered.
  await page.addStyleTag({ content: '.topbar { visibility: visible !important }' })
  await page.getByRole('button', { name: 'Background motion' }).click()
  await page.waitForTimeout(300)
  check('switch stops the motion', (await sample(page)).every(cloud => !cloud.running && cloud.x === 0 && cloud.y === 0 && cloud.opacity === 1))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(600)
  check('choice survives a reload', (await sample(page)).every(cloud => !cloud.running))
  check('switch says it is off', await page.getByRole('button', { name: 'Background motion' }).getAttribute('aria-pressed') === 'false')
  const still = await cpu(page, 10000)
  console.log('     still:', `${still.task} ms of tasks in 10 s`)
  await context.close()
}

// 3. Reduced motion: never moves, and the switch is not offered.
{
  const { context, page } = await open({ reducedMotion: 'reduce' })
  await page.waitForTimeout(800)
  check('reduced motion keeps it still', (await sample(page)).every(cloud => !cloud.running && cloud.x === 0))
  check('no switch under reduced motion', !(await page.getByRole('button', { name: 'Background motion' }).isVisible()))
  await context.close()
}

await browser.close()
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'backdrop behaves')
process.exit(failures.length ? 1 : 0)
